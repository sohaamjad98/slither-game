
// Collision detection between snakes and with the world border (Role 1).
//
// Rule: a snake dies when its head comes within collisionRadius of any
// segment of another snake, or leaves the world. Its own body is ignored, so
// a snake can cross itself. Head-to-head contact kills both, since each head
// is also segment 0 of the other's body.
//
// Why a spatial grid: comparing every head with every segment of every other
// snake costs (snakes x total segments) checks per tick, which grows quickly
// as snakes grow. Instead, all segments are put into a grid once per tick,
// and each head only looks at the cells around it.

import { SpatialGrid } from "./spatialGrid.js";

// Handles collisions between snakes and world boundaries.
export class Collision {
    constructor(cellSize = 50, collisionRadius = 10) {
        this.grid = new SpatialGrid(cellSize);
        this.collisionRadius = collisionRadius;
    }

    // Adds all living snake segments to the spatial grid. The grid is rebuilt
    // from scratch every tick: every snake moves every tick, so updating it
    // in place would touch as many entries as rebuilding it, with more code.
    buildGrid(snakes) {
        this.grid.clear();

        for (const snake of snakes.values()) {
            if (!snake.alive) {
                continue;
            }

            for (const segment of snake.segments) {
                this.grid.insert({
                    snakeId: snake.id,
                    x: segment.x,
                    y: segment.y
                });
            }
        }
    }

    // Checks whether a snake has left the game world.
    checkBoundary(snake, width, height) {
        return (
            snake.x < 0 ||
            snake.x > width ||
            snake.y < 0 ||
            snake.y > height
        );
    }

    // Checks whether a snake hits another snake. The grid query returns every
    // segment in the cells that overlap a square around the head, so it may
    // include segments slightly too far away; the exact distance test below
    // removes those.
    checkSnakeCollision(snake) {
        const nearby = this.grid.query(
            snake.x,
            snake.y,
            this.collisionRadius
        );

        for (const segment of nearby) {

            // Ignore the snake's own body.
            if (segment.snakeId === snake.id) {
                continue;
            }

            const dx = snake.x - segment.x;
            const dy = snake.y - segment.y;

            const distance = Math.hypot(dx, dy);

            if (distance <= this.collisionRadius) {
                return true;
            }
        }

        return false;
    }

    // Returns the IDs of all snakes that collided. All snakes are checked
    // against the same positions before anyone is removed, so the result does
    // not depend on the order the snakes are stored in.
    detectCollisions(snakes, width, height) {
        this.buildGrid(snakes);

        const deadSnakes = new Set();

        for (const snake of snakes.values()) {
            if (!snake.alive) {
                continue;
            }

            if (this.checkBoundary(snake, width, height) ||
                this.checkSnakeCollision(snake)) {

                deadSnakes.add(snake.id);
            }
        }

        return deadSnakes;
    }
}
