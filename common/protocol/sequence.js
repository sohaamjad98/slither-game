// Tracks a stream of 32-bit sequence numbers sent over UDP.
// accept() is true only for a number newer than every one seen before, so
// duplicates and reordered (stale) datagrams are dropped. Numbers skipped
// between two accepted ones are counted in `missing` as a loss estimate.
// Comparison is modulo 2^32, so the counter may wrap.

export class SequenceWindow {
    constructor() {
        this.last = -1;     // nothing seen yet
        this.missing = 0;
    }

    accept(seq) {
        if (!Number.isInteger(seq) || seq < 0 || seq > 0xffffffff) return false;
        if (this.last === -1) {
            this.last = seq;    // the first number can start anywhere
            return true;
        }
        const ahead = (seq - this.last) >>> 0;
        if (ahead === 0 || ahead >= 0x80000000) return false;
        this.missing += ahead - 1;
        this.last = seq;
        return true;
    }
}
