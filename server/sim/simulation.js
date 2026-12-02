
import { World } from "./world.js";

// Controls the main server-side game simulation.
export class Simulation {
    constructor(tickRate = 30) {
        this.world = new World();

        this.tickRate = tickRate;
        this.deltaTime = 1 / tickRate;
        this.tickNumber = 0;

        this.inputQueue = new Map();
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

    // Stores the latest valid input from a player.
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

    // Performs one complete simulation update.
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

    // Starts the fixed-step simulation loop.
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

