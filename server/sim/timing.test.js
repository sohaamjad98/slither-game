
import { test } from "node:test";
import assert from "node:assert/strict";
import { performance } from "node:perf_hooks";
import { Simulation } from "./simulation.js";

// Checks the actual tick frequency of the game loop.
test("Simulation maintains real-time tick frequency", async () => {
    const simulation = new Simulation();

    for (let i = 0; i < 10; i++) {
        simulation.addPlayer(`player${i}`);
    }

    const start = performance.now();

    try {
        simulation.start();

        // Run the simulation for five seconds.
        await new Promise(resolve => {
            setTimeout(resolve, 5000);
        });
    } finally {
        simulation.stop();
    }

    const elapsed = (performance.now() - start) / 1000;
    const actualRate = simulation.tickNumber / elapsed;

    console.log(`Elapsed time: ${elapsed.toFixed(2)} seconds`);
    console.log(`Total ticks: ${simulation.tickNumber}`);
    console.log(`Expected tick rate: 30 Hz`);
    console.log(`Actual tick rate: ${actualRate.toFixed(2)} Hz`);

    // Allow a small difference due to timer scheduling.
    assert.ok(actualRate >= 28);
    assert.ok(actualRate <= 32);
});

// Checks whether stopping prevents further updates.
test("Simulation stops updating after stop", async () => {
    const simulation = new Simulation();

    simulation.start();

    await new Promise(resolve => {
        setTimeout(resolve, 200);
    });

    simulation.stop();

    const stoppedTick = simulation.tickNumber;

    await new Promise(resolve => {
        setTimeout(resolve, 200);
    });

    assert.equal(simulation.tickNumber, stoppedTick);
});
