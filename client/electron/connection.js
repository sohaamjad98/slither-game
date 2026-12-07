import net from 'node:net';
import dgram from 'node:dgram';
import { performance } from 'node:perf_hooks';
// Byte layouts, TCP framing and sequence checks come from the shared protocol
// library (common/protocol/PROTOCOL.md), the same code the server and bots use.
import {
  frame,
  createFrameReader,
  encode,
  decode,
  SequenceWindow,
} from '../../common/protocol/index.js';

export class Connection {
  constructor(emit) {
    this.emit = emit;
    this.generation = 0;
  }

  connect(address, name = '') {
    this.close();
    if (
      typeof address !== 'string' ||
      !/^[a-zA-Z0-9.-]+(?::\d{1,5})?$/.test(address)
    ) {
      this.emit({
        type: 'error',
        message: 'Use a hostname or IPv4 address, optionally :port.',
      });
      return;
    }
    const [host, portText = '4000'] = address.split(':');
    const port = Number(portText);
    if (port < 1 || port > 65535) {
      this.emit({
        type: 'error',
        message: 'Port must be 1 to 65535.',
      });
      return;
    }
    const generation = this.generation;
    const current = () => generation === this.generation;
    const fail = (message) => {
      if (current()) {
        this.close();
        this.emit({
          type: 'error',
          message,
        });
      }
    };
    this.input = {
      heading: 0,
      boost: false,
    };
    this.seq = 0;
    // Snapshots carry a per-client sequence; older or duplicate ones are dropped
    // and gaps are counted so the HUD/metrics can show snapshot loss.
    this.snapshots = new SequenceWindow();
    this.emit({
      type: 'connecting',
    });
    const tcp = (this.tcp = net.createConnection({
      host,
      port,
    }));
    tcp.setNoDelay(true);
    this.deadline = setTimeout(
      () => fail('Connection timed out. Check the server and both ports.'),
      6000
    );
    tcp.on('connect', () =>
      tcp.write(
        frame({
          type: 'join',
          name: typeof name === 'string' ? name : '',
        })
      )
    );
    tcp.on('error', (error) =>
      fail(`Cannot connect: ${error.code ?? error.message}`)
    );
    tcp.on('close', () => fail('Disconnected from server.'));
    tcp.on(
      'data',
      createFrameReader(
        (message) => {
          if (!current()) return;
          if (message.type === 'join_error')
            return fail(`Server refused: ${message.reason}`);
          if (message.type === 'welcome' && !this.welcome) {
            if (
              !Number.isInteger(message.udpPort) ||
              message.udpPort < 1 ||
              message.udpPort > 65535 ||
              !Number.isFinite(message.tickRate) ||
              message.tickRate <= 0 ||
              !Number.isFinite(message.width) ||
              message.width <= 0 ||
              !Number.isFinite(message.height) ||
              message.height <= 0 ||
              typeof message.playerId !== 'string' ||
              typeof message.token !== 'string'
            )
              return fail('Invalid server handshake.');
            this.welcome = message;
            const udp = (this.udp = dgram.createSocket('udp4'));
            udp.on('error', (error) =>
              fail(`UDP error: ${error.code ?? error.message}`)
            );
            udp.bind(0, () => {
              if (!current()) return;
              udp.connect(message.udpPort, tcp.remoteAddress, () => {
                if (!current()) return;
                clearTimeout(this.deadline);
                this.lastSnapshot = performance.now();
                this.emit({
                  ...message,
                  token: undefined,
                });
                this.sendInput(); // register udp reply address
                this.inputTimer = setInterval(
                  () => this.sendInput(),
                  1000 / 30
                );
                this.heartbeat = setInterval(() => {
                  tcp.write(
                    frame({
                      type: 'ping',
                      time: performance.now(),
                    })
                  );
                  if (performance.now() - this.lastSnapshot > 5000)
                    fail('No game snapshots. Check UDP access.');
                }, 1000);
              });
            });
            udp.on('message', (data) => {
              if (!current()) return;
              const snapshot = decode(data);
              if (
                snapshot?.type !== 'snapshot' ||
                !Number.isSafeInteger(snapshot.tick) ||
                typeof snapshot.alive !== 'boolean' ||
                !Array.isArray(snapshot.snakes) ||
                !Array.isArray(snapshot.pellets) ||
                !Array.isArray(snapshot.leaderboard)
              )
                return;
              this.lastSnapshot = performance.now();
              if (!this.snapshots.accept(snapshot.seq)) return;
              this.emit(snapshot);
            });
          } else if (message.type === 'pong') {
            this.emit({
              type: 'latency',
              ms: Math.max(0, performance.now() - message.time),
            });
          } else if (
            message.type === 'death' &&
            Number.isSafeInteger(message.tick)
          )
            this.emit(message);
        },
        () => fail('Invalid server message.')
      )
    );
  }

  setInput(input) {
    if (
      input &&
      Number.isFinite(input.heading) &&
      typeof input.boost === 'boolean'
    ) {
      if (!this.input) this.input = {};
      this.input.heading = input.heading;
      this.input.boost = input.boost;
    }
  }

  sendInput() {
    if (!this.udp || !this.welcome) return;
    this.udp.send(
      encode({
        type: 'input',
        token: this.welcome.token,
        ...this.input,
        seq: ++this.seq,
      }),
      () => { }
    );
  }

  close() {
    this.generation++;
    clearTimeout(this.deadline);
    clearInterval(this.inputTimer);
    clearInterval(this.heartbeat);
    if (this.tcp) {
      if (this.tcp.writable)
        this.tcp.end(
          frame({
            type: 'leave',
          })
        );
      this.tcp.destroy();
    }
    if (this.udp) this.udp.close();
    this.tcp = this.udp = this.welcome = null;
  }
}
