
# Server World Simulation

## Overview

This module handles the server-side game logic for our
multiplayer Slither.io-style game.

The server controls movement, collisions, food consumption,
player deaths, respawning, scoring, and world updates.

## File Structure

| File | Responsibility |
|---|---|
| snake.js | Movement, turning, growth and boosting |
| pellet.js | Food pellet properties |
| world.js | World management and player interactions |
| spatialGrid.js | Efficient nearby object searches |
| collision.js | Snake and boundary collision detection |
| simulation.js | Main simulation loop and input processing |
| simulation.test.js | Unit and integration tests |
| timing.test.js | Real-time tick frequency tests |
| benchmark.js | Performance testing |

## Requirements

- Node.js
- JavaScript ES modules
- No external dependencies for the simulation module

Developed and tested using Node.js v24.17.0.

## Game Configuration

| Setting | Value |
|---|---|
| World size | 2000 x 2000 |
| Tick rate | 30 Hz |
| Initial snake length | 10 segments |
| Minimum snake length | 5 segments |
| Normal speed | 120 units/sec |
| Boost speed | 200 units/sec |
| Boost cost | 1 segment per 0.5 seconds |
| Segment spacing | 10 units |
| Target pellet count | 200 |
| Pellet consumption radius | 15 units |
| Collision radius | 10 units |
| Spatial grid cell size | 50 units |
| Respawn delay | 3 seconds |
| Spawn clearance | 30 units |

## Networking Integration

Import the Simulation class:

```javascript
import { Simulation } from "./sim/simulation.js";

const simulation = new Simulation();
```

### Add a player

```javascript
simulation.addPlayer("player1");
```

Returns the player's Snake object or null if a safe
spawn location cannot be found.

### Remove a player

```javascript
simulation.removePlayer("player1");
```

Removes the player and clears their pending inputs.

### Receive player input

```javascript
simulation.queueInput(
    "player1",
    Math.PI / 2,
    true,
    1
);
```

Input parameters:

- Player ID
- Heading in radians
- Boost flag (boolean)
- Input sequence number (nonnegative integer)

Returns true if the input is accepted and false otherwise.

Invalid, duplicate, and outdated inputs are rejected.
Only the latest accepted input is applied during each tick.

### Receive world updates

```javascript
simulation.setStateUpdateHandler(state => {
    // Networking layer broadcasts state to clients.
});
```

The callback receives the updated world state after
each simulation tick.

### Start the simulation

```javascript
simulation.start();
```

### Stop the simulation

```javascript
simulation.stop();
```

### Get the current world state

```javascript
const state = simulation.getState();
```

## World State Format

The following is an abbreviated example of a tick update:

```json
{
    "tick": 1,
    "width": 2000,
    "height": 2000,
    "snakes": [
        {
            "id": "player1",
            "x": 500,
            "y": 500,
            "heading": 0,
            "score": 0,
            "alive": true,
            "boosting": false,
            "segments": [
                {
                    "x": 500,
                    "y": 500
                }
            ]
        }
    ],
    "pellets": [
        {
            "id": "pellet1",
            "x": 200,
            "y": 300,
            "value": 1
        }
    ],
    "leaderboard": [
        {
            "id": "player1",
            "score": 0
        }
    ],
    "deaths": []
}
```

The actual state contains all snake segments and pellets.

The deaths array contains player IDs that died during
the current tick. It is included in tick updates.

## Simulation Tick Order

1. Apply player inputs.
2. Update respawn timers.
3. Move living snakes.
4. Detect collisions.
5. Process deaths.
6. Check pellet consumption.
7. Replenish food pellets.
8. Generate and send the updated world state.

## Gameplay Rules

- Snakes grow when they consume food.
- Boosting increases speed but consumes body length.
- Snakes cannot boost below their minimum length.
- Colliding with another snake or leaving the world
  causes death.
- Self-collision is ignored.
- Head-to-head collisions kill both snakes.
- Dead snakes drop food pellets.
- Players automatically respawn at safe locations.
- Scores reset after respawning.
- The leaderboard ranks living players by score.

## Running Tests

From the project root:

```bash
node --test server/sim/*.test.js
```

Final test results:

- Total tests: 76
- Passed: 76
- Failed: 0

## Performance Benchmark

```bash
node server/sim/benchmark.js
```

Each player configuration was tested for 3000 ticks.

| Players | Average Tick | Slowest Tick | Over Budget |
|---|---|---|---|
| 10 | 0.0421 ms | 5.1810 ms | 0 |
| 25 | 0.1959 ms | 0.6318 ms | 0 |
| 50 | 0.7784 ms | 2.8496 ms | 0 |
| 100 | 3.4265 ms | 9.7119 ms | 0 |

Tick processing budget: 33.33 ms.

Total benchmark ticks: 12000.

Measured real-time tick frequency: 29.39 Hz.

## Integration Notes

- The simulation is authoritative.
- Clients should send inputs rather than directly
  modifying player positions.
- The networking layer is responsible for transmitting
  world updates to connected clients.
- The networking layer must handle unsuccessful player
  spawning.
- The final protocol format must be coordinated with
  the networking and protocol team members.
- Benchmark results measure local simulation performance,
  not network latency or client rendering performance.
