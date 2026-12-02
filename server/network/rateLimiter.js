// the token bucket algorithm is used to rate-limit incoming message floods

export class RateLimiter {
    
    constructor(ratePerSecond, burst, now = Date.now) {
        this.rate = ratePerSecond;
        this.burst = burst;
        this.now = now;
        this.tokens = burst;
        this.last = now();
    }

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
