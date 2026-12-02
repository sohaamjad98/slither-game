
import { SpatialGrid } from "./spatialGrid.js";

// Handles collisions between snakes and world boundaries.
export class Collision {
    constructor(cellSize = 50, collisionRadius = 10) {
        this.grid = new SpatialGrid(cellSize);
        this.collisionRadius = collisionRadius;
    }

    // Adds all living snake segments to the spatial grid.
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

    // Checks whether a snake hits another snake.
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

    // Returns the IDs of all snakes that collided.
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
