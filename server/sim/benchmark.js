
// Simulation benchmark (Role 1): node server/sim/benchmark.js
//
// Runs the tick function as fast as possible with 10, 25 and 50 players
// steering randomly, and reports how long ticks take compared with the
// 33.3 ms budget of a 30 Hz loop. It measures the simulation alone, with no
// networking, so it shows how much of the budget the game rules use.

import { performance } from "node:perf_hooks";
import { Simulation } from "./simulation.js";

// Measures simulation performance with multiple players.
function runBenchmark(playerCount, totalTicks = 3000) {
    const simulation = new Simulation();

    for (let i = 0; i < playerCount; i++) {
        simulation.addPlayer(`player${i}`);
    }

    let totalTime = 0;
    let maxTime = 0;
    let slowTicks = 0;

    const tickBudget = 1000 / simulation.tickRate;

    for (let tick = 0; tick < totalTicks; tick++) {

        // Simulate changing player inputs.
        for (let i = 0; i < playerCount; i++) {
            simulation.queueInput(
                `player${i}`,
                Math.random() * Math.PI * 2,
                Math.random() < 0.2,
                tick
            );
        }

        const start = performance.now();

        simulation.tick();

        const elapsed = performance.now() - start;

        totalTime += elapsed;
        maxTime = Math.max(maxTime, elapsed);

        if (elapsed > tickBudget) {
            slowTicks++;
        }
    }

    const averageTime = totalTime / totalTicks;

    console.log("------------------------------");
    console.log(`Players: ${playerCount}`);
    console.log(`Total ticks: ${totalTicks}`);
    console.log(`Average tick: ${averageTime.toFixed(4)} ms`);
    console.log(`Slowest tick: ${maxTime.toFixed(4)} ms`);
    console.log(`Tick budget: ${tickBudget.toFixed(2)} ms`);
    console.log(`Ticks over budget: ${slowTicks}`);
    console.log(`Total time: ${totalTime.toFixed(2)} ms`);
}

// Test different numbers of players.
runBenchmark(10);
runBenchmark(25);
runBenchmark(50);
runBenchmark(100);
