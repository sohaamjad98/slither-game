// the token bucket algorithm is used to rate-limit incoming message floods
//
// Why a token bucket: the bucket holds up to `burst` tokens and refills at
// `ratePerSecond`; each message spends one. A steady client never runs out,
// and a short burst (packets that queued up in the network and arrive
// together) is allowed, but a flood empties the bucket and is dropped. It
// needs only two numbers per client, so it is cheap to keep for every player.

export class RateLimiter {

    // now: injectable clock, so tests can control time.
    constructor(ratePerSecond, burst, now = Date.now) {
        this.rate = ratePerSecond;
        this.burst = burst;
        this.now = now;
        this.tokens = burst;
        this.last = now();
    }

    // true if a message may be processed now. Refilling lazily, from the time
    // since the last call, means no timer is needed per client.
    allow() {

        const time = this.now();
        const refill = ((time - this.last) / 1000) * this.rate;
        this.tokens = Math.min(this.burst, this.tokens + refill);
        this.last = time;

        if (this.tokens < 1) {
            return false;
        }

        this.tokens -= 1;
        return true;
    }
}
