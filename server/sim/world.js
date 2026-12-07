
// The game world: every snake and pellet, and the rules between them (Role 1).
//
// Snakes and pellets are kept in Maps keyed by id, so a player can be found,
// added or removed in constant time when they join, die or leave, and ids
// stay stable for the network (clients match snakes across snapshots by id).

import { Snake } from "./snake.js";
import { Pellet } from "./pellet.js";
import { Collision } from "./collision.js";

// Manages snakes, pellets and player interactions.
export class World {
    constructor(width = 2000, height = 2000) {
        this.width = width;
        this.height = height;

        this.snakes = new Map();
        this.pellets = new Map();

        this.nextPelletId = 1;
        this.pelletTarget = 200;
        this.eatRadius = 15;

        this.collision = new Collision();

        this.respawnDelay = 3;          // seconds a dead player waits
        this.respawnTimers = new Map(); // dead player id -> seconds left

        // A new snake must be at least this far from every living snake, so
        // nobody spawns into a body and dies instantly.
        this.spawnClearance = 30;
        // Random placement is retried this many times; with up to 32 snakes
        // in a 2000 x 2000 world almost every first try succeeds.
        this.maxSpawnAttempts = 100;
    }

    // Checks whether a new snake has enough space.
    isSpawnSafe(candidate) {
        for (const segment of candidate.segments) {

            // Check world boundaries.
            if (segment.x < 0 ||
                segment.x > this.width ||
                segment.y < 0 ||
                segment.y > this.height) {
                return false;
            }

            // Check existing living snakes.
            for (const snake of this.snakes.values()) {
                if (!snake.alive) {
                    continue;
                }

                for (const existing of snake.segments) {
                    const distance = Math.hypot(
                        segment.x - existing.x,
                        segment.y - existing.y
                    );

                    if (distance <= this.spawnClearance) {
                        return false;
                    }
                }
            }
        }

        return true;
    }

    // Searches for a safe spawn location by trying random spots 100 units
    // inside the border. Random spots spread players out without needing a
    // map of free space; returns null if every attempt was blocked.
    findSafeSpawn(id) {
        for (let attempt = 0;
             attempt < this.maxSpawnAttempts;
             attempt++) {

            const x = 100 +
                Math.random() * (this.width - 200);

            const y = 100 +
                Math.random() * (this.height - 200);

            const candidate = new Snake(id, x, y);

            if (this.isSpawnSafe(candidate)) {
                return candidate;
            }
        }

        // No safe location was found.
        return null;
    }

    // Adds a player to the game world.
    addSnake(id) {
        if (this.snakes.has(id)) {
            return this.snakes.get(id);
        }

        const snake = this.findSafeSpawn(id);

        if (!snake) {
            return null;
        }

        this.snakes.set(id, snake);

        return snake;
    }

    // Removes a player from the game world.
    removeSnake(id) {
        this.snakes.delete(id);
        this.respawnTimers.delete(id);
    }

    // Creates a food pellet at a given location.
    spawnPellet(x, y, value = 1) {
        const id = `pellet${this.nextPelletId++}`;

        const pellet = new Pellet(id, x, y, value);

        this.pellets.set(id, pellet);

        return pellet;
    }

    // Creates a pellet at a random location.
    spawnRandomPellet() {
        const x = Math.random() * this.width;
        const y = Math.random() * this.height;

        return this.spawnPellet(x, y);
    }

    // Maintains the target number of food pellets.
    maintainPellets() {
        while (this.pellets.size < this.pelletTarget) {
            this.spawnRandomPellet();
        }
    }

    // Updates the position of every living snake.
    moveSnakes(deltaTime) {
        for (const snake of this.snakes.values()) {
            if (snake.alive) {
                snake.move(deltaTime);
            }
        }
    }

    // ronak note: role 1 add real pellet pull near snake heads client suction is just visual
    // Checks whether snakes are close enough to eat pellets. Every living
    // head is compared with every pellet: about 10 x 200 distance checks per
    // tick with ten players, cheap enough that a spatial grid is not needed
    // here. Deleting from a Map while iterating it is safe in JavaScript.
    checkPelletConsumption() {
        for (const snake of this.snakes.values()) {
            if (!snake.alive) {
                continue;
            }

            for (const pellet of this.pellets.values()) {
                const dx = snake.x - pellet.x;
                const dy = snake.y - pellet.y;

                const distance = Math.hypot(dx, dy);

                if (distance <= this.eatRadius) {
                    snake.grow(pellet.value);
                    this.pellets.delete(pellet.id);
                }
            }
        }
    }

    // Marks a snake as dead and drops food pellets. The snake object stays in
    // the Map while dead (alive = false), so its player keeps their id and
    // session; respawnSnake() later replaces it with a fresh snake.
    killSnake(id) {
        const snake = this.snakes.get(id);

        if (!snake || !snake.alive) {
            return;
        }

        snake.alive = false;
        snake.boosting = false;

        // ronak note: role 1 and role 3 mark death food so bigger drops work even if the client missed the death
        for (const segment of snake.segments) {
            if (segment.x >= 0 &&
                segment.x <= this.width &&
                segment.y >= 0 &&
                segment.y <= this.height) {

                this.spawnPellet(segment.x, segment.y);
            }
        }

        this.respawnTimers.set(id, this.respawnDelay);
    }

    // Detects collisions and processes player deaths.
    checkCollisions() {
        const deaths = this.collision.detectCollisions(
            this.snakes,
            this.width,
            this.height
        );

        for (const id of deaths) {
            this.killSnake(id);
        }

        return deaths;
    }

    // Creates a new snake at a safe location. A new object (score 0, initial
    // length) replaces the dead one, so nothing from the old life carries over.
    respawnSnake(id) {
        const snake = this.snakes.get(id);

        if (!snake || snake.alive) {
            return;
        }

        const newSnake = this.findSafeSpawn(id);

        // Retry later if no safe location is available.
        if (!newSnake) {
            this.respawnTimers.set(id, 1);
            return null;
        }

        this.snakes.set(id, newSnake);
        this.respawnTimers.delete(id);

        return newSnake;
    }

    // Updates respawn timers for dead players. The small epsilon absorbs
    // floating-point error: subtracting 1/30 from 3 ninety times leaves about
    // 6e-16, not 0, which would otherwise delay every respawn by one tick.
    updateRespawns(deltaTime) {
        for (const [id, time] of this.respawnTimers) {
            const remaining = time - deltaTime;

            if (remaining <= 0.000001) {
                this.respawnSnake(id);
            } else {
                this.respawnTimers.set(id, remaining);
            }
        }
    }

    // Returns living players ranked by score, highest first. Dead players
    // are left out because their score resets when they respawn.
    getLeaderboard() {
        return Array.from(this.snakes.values())
            .filter(snake => snake.alive)
            .map(snake => ({
                id: snake.id,
                score: snake.score
            }))
            .sort((a, b) => b.score - a.score);
    }

    // Returns the current world state for networking. It is a copy made of
    // plain objects: the networking layer can filter and encode it without
    // any risk of changing the simulation's own snakes and segments.
    getState() {
        return {
            width: this.width,
            height: this.height,

            snakes: Array.from(this.snakes.values()).map(
                snake => ({
                    id: snake.id,
                    x: snake.x,
                    y: snake.y,
                    heading: snake.heading,
                    score: snake.score,
                    alive: snake.alive,
                    // Reported only when actually going faster: a snake at
                    // minimum length cannot boost even if the flag is set.
                    boosting: snake.boosting &&
                        snake.speed === snake.boostSpeed,
                    segments: snake.segments.map(
                        segment => ({
                            x: segment.x,
                            y: segment.y
                        })
                    )
                })
            ),

            pellets: Array.from(this.pellets.values()).map(
                pellet => ({
                    id: pellet.id,
                    x: pellet.x,
                    y: pellet.y,
                    value: pellet.value
                })
            ),

            leaderboard: this.getLeaderboard()
        };
    }
}
