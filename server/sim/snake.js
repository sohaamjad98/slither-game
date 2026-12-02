
// Represents an individual snake in the game.
// Handles movement, turning, body segments, growth and boosting.

export class Snake {
    constructor(id, x, y) {
        this.id = id;
        this.x = x;
        this.y = y;

        this.heading = 0;
        this.targetHeading = 0;
        this.speed = 120;

        this.normalSpeed = 120;
        this.boostSpeed = 200;
        this.minLength = 5;
        this.boostTimer = 0;
        this.boostInterval = 0.5;

        this.score = 0;
        this.alive = true;
        this.boosting = false;

        this.segmentSpacing = 10;
        this.turnRate = Math.PI * 2;
        this.segments = [];

        // Create the initial body behind the head.
        for (let i = 0; i < 10; i++) {
            this.segments.push({
                x: x - i * this.segmentSpacing,
                y: y
            });
        }
    }

    // Stores the direction requested by the player.
    setHeading(heading) {
        this.targetHeading = heading;
    }

    // Limits turning speed to prevent instant sharp turns.
    updateHeading(deltaTime) {
        let difference = this.targetHeading - this.heading;

        difference = Math.atan2(
            Math.sin(difference),
            Math.cos(difference)
        );

        const maxTurn = this.turnRate * deltaTime;

        if (Math.abs(difference) <= maxTurn) {
            this.heading += difference;
        } else {
            this.heading += Math.sign(difference) * maxTurn;
        }
    }

    // Updates the head position and body segments.
    move(deltaTime) {
        if (!this.alive) {
            return;
        }

        this.updateHeading(deltaTime);
        this.updateBoost(deltaTime);

        this.x += Math.cos(this.heading) * this.speed * deltaTime;
        this.y += Math.sin(this.heading) * this.speed * deltaTime;

        this.segments[0] = {
            x: this.x,
            y: this.y
        };

        // ronak note: role 1 tail freezes below segment spacing use head path history
        // Each body segment follows the previous segment.
        for (let i = 1; i < this.segments.length; i++) {
            const previous = this.segments[i - 1];
            const current = this.segments[i];

            const dx = previous.x - current.x;
            const dy = previous.y - current.y;
            const distance = Math.hypot(dx, dy);

            if (distance > this.segmentSpacing) {
                current.x = previous.x -
                    (dx / distance) * this.segmentSpacing;

                current.y = previous.y -
                    (dy / distance) * this.segmentSpacing;
            }
        }
    }

    // Increases the snake's length and score after eating.
    grow(amount = 1) {
        for (let i = 0; i < amount; i++) {
            const tail = this.segments[this.segments.length - 1];

            this.segments.push({
                x: tail.x,
                y: tail.y
            });
        }

        this.score += amount;
    }

    // Stores whether the player wants to boost.
    setBoost(boosting) {
        this.boosting = boosting;
    }

    // Increases speed while consuming body length.
    updateBoost(deltaTime) {
        if (this.boosting &&
            this.segments.length > this.minLength) {

            this.speed = this.boostSpeed;
            this.boostTimer += deltaTime;

            while (this.boostTimer + 0.000000001 >=
                   this.boostInterval &&
                   this.segments.length > this.minLength) {

                this.segments.pop();

                this.boostTimer = Math.max(
                    0,
                    this.boostTimer - this.boostInterval
                );
            }

            if (this.segments.length <= this.minLength) {
                this.speed = this.normalSpeed;
                this.boostTimer = 0;
            }

        } else {
            this.speed = this.normalSpeed;

            // Preserve accumulated boost time when released.
            if (this.segments.length <= this.minLength) {
                this.boostTimer = 0;
            }
        }
    }
}
