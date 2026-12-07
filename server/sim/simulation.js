
// Server-side game simulation: the fixed-rate tick loop (Role 1).
//
// The server is authoritative: clients only send a heading and a boost flag,
// and this loop alone decides where every snake is. It never touches a
// socket. The networking layer (server/network) pushes inputs in through
// queueInput() and receives each tick's world state through the handler set
// with setStateUpdateHandler(). Keeping the two apart means the simulation
// can be unit-tested and benchmarked without any network.

import { World } from "./world.js";

// Controls the main server-side game simulation.
export class Simulation {
    constructor(tickRate = 30) {
        this.world = new World();

        this.tickRate = tickRate;
        // Every tick advances the world by the same fixed time step, not by
        // the measured time since the last tick. That keeps movement and
        // collisions deterministic and testable; if the timer runs late, the
        // game runs slightly slower instead of snakes jumping forward.
        this.deltaTime = 1 / tickRate;
        this.tickNumber = 0;

        // player id -> latest accepted input. Only the newest input matters,
        // so a Map (one slot per player) is enough: several inputs arriving
        // within one tick cost one update, and a flood cannot grow a queue.
        this.inputQueue = new Map();
        // player id -> sequence number of the newest accepted input. Used to
        // drop stale UDP packets, and echoed to the client in each snapshot
        // ("ack") so it knows which of its inputs has been applied.
        this.lastInputSequence = new Map();

        this.timer = null;
        this.running = false;
        this.onStateUpdate = null;

        this.world.maintainPellets();
    }

    // Adds a new player to the simulation.
    addPlayer(id) {
        return this.world.addSnake(id);
    }

    // Removes a disconnected player.
    removePlayer(id) {
        this.world.removeSnake(id);
        this.inputQueue.delete(id);
        this.lastInputSequence.delete(id);
    }

    // Stores the latest valid input from a player. Returns false for input
    // that must not reach the world: an unknown or dead player, a value that
    // is not a finite number, or a sequence number not newer than the last.
    queueInput(id, heading, boosting, sequence) {
        const snake = this.world.snakes.get(id);

        if (!snake || !snake.alive) {
            return false;
        }

        if (!Number.isFinite(heading) ||
            typeof boosting !== "boolean" ||
            !Number.isSafeInteger(sequence) ||
            sequence < 0) {
            return false;
        }

        const lastSequence =
            this.lastInputSequence.get(id) ?? -1;

        // Ignore outdated or duplicate inputs.
        if (sequence <= lastSequence) {
            return false;
        }

        this.lastInputSequence.set(id, sequence);

        this.inputQueue.set(id, {
            heading: heading,
            boosting: boosting,
            sequence: sequence
        });

        return true;
    }

    // Applies the latest input to each player.
    applyInputs() {
        for (const [id, input] of this.inputQueue) {
            const snake = this.world.snakes.get(id);

            if (snake && snake.alive) {
                snake.setHeading(input.heading);
                snake.setBoost(input.boosting);
            }
        }

        this.inputQueue.clear();
    }

    // Performs one complete simulation update. The order matters:
    //   inputs first, so steering received before this tick takes effect now;
    //   respawns before movement, so a respawned snake moves this tick;
    //   collisions after movement, on the new positions;
    //   eating after collisions, so a snake that crashed this tick cannot also eat;
    //   pellets topped up last, so the state sent out is complete.
    tick() {
        this.applyInputs();

        this.world.updateRespawns(this.deltaTime);
        this.world.moveSnakes(this.deltaTime);

        const deaths = this.world.checkCollisions();

        this.world.checkPelletConsumption();
        this.world.maintainPellets();

        this.tickNumber++;

        const state = {
            tick: this.tickNumber,
            ...this.world.getState(),
            deaths: Array.from(deaths)
        };

        // Sends the updated state to the networking layer.
        if (this.onStateUpdate) {
            this.onStateUpdate(state);
        }

        return state;
    }

    // Starts the fixed-step simulation loop. setInterval is simple but can
    // fire slightly late; the evaluation measured 28.7 to 30.1 ticks per
    // second instead of exactly 30 (report §4.6).
    start() {
        if (this.running) {
            return;
        }

        this.running = true;

        this.timer = setInterval(() => {
            this.tick();
        }, 1000 / this.tickRate);
    }

    // Stops the simulation loop.
    stop() {
        if (this.timer !== null) {
            clearInterval(this.timer);
            this.timer = null;
        }

        this.running = false;
    }

    // Registers a function to receive world updates.
    setStateUpdateHandler(handler) {
        this.onStateUpdate = handler;
    }

    // Returns the current game state.
    getState() {
        return {
            tick: this.tickNumber,
            ...this.world.getState()
        };
    }
}

