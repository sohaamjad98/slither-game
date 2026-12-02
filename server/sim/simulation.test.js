
import { test } from "node:test";
import assert from "node:assert/strict";
import { Snake } from "./snake.js";
import { Pellet } from "./pellet.js";
import { World } from "./world.js";
import { SpatialGrid } from "./spatialGrid.js";
import { Collision } from "./collision.js";
import { Simulation } from "./simulation.js";


// Checks whether a snake moves correctly.
test("Snake moves forward", () => {
    const snake = new Snake("player1", 100, 100);

    snake.move(1);

    assert.equal(snake.x, 220);
    assert.equal(snake.y, 100);
});


// Checks the initial snake length.
test("Snake starts with 10 segments", () => {
    const snake = new Snake("player1", 100, 100);

    assert.equal(snake.segments.length, 10);
});

// Checks whether the snake can change direction.
test("Snake can turn", () => {
    const snake = new Snake("player1", 100, 100);

    snake.setHeading(Math.PI / 2);
    snake.move(1);

    assert.ok(Math.abs(snake.x - 100) < 0.001);
    assert.ok(Math.abs(snake.y - 220) < 0.001);
});

// Checks whether the body follows the head.
test("Snake body follows the head", () => {
    const snake = new Snake("player1", 100, 100);

    snake.move(1 / 30);

    assert.equal(snake.segments[0].x, snake.x);
    assert.equal(snake.segments[0].y, snake.y);

    const distance = Math.hypot(
        snake.segments[0].x - snake.segments[1].x,
        snake.segments[0].y - snake.segments[1].y
    );

    assert.ok(distance <= snake.segmentSpacing + 0.001);
});

// Checks that dead snakes cannot move.
test("Dead snake cannot move", () => {
    const snake = new Snake("player1", 100, 100);

    snake.alive = false;
    snake.move(1);

    assert.equal(snake.x, 100);
    assert.equal(snake.y, 100);
});


// Checks whether eating increases length and score.
test("Snake grows after eating", () => {
    const snake = new Snake("player1", 100, 100);

    snake.grow(2);

    assert.equal(snake.segments.length, 12);
    assert.equal(snake.score, 2);
});

// Checks whether boosting increases movement speed.
test("Boost increases snake speed", () => {
    const snake = new Snake("player1", 100, 100);

    snake.setBoost(true);
    snake.move(0.1);

    assert.equal(snake.speed, 200);
    assert.equal(snake.x, 120);
});

// Checks whether boosting consumes body length.
test("Boost reduces snake length", () => {
    const snake = new Snake("player1", 100, 100);

    snake.setBoost(true);
    snake.move(0.5);

    assert.equal(snake.segments.length, 9);
});

// Checks whether the snake maintains its minimum length.
test("Snake cannot boost below minimum length", () => {
    const snake = new Snake("player1", 100, 100);

    snake.setBoost(true);

    for (let i = 0; i < 300; i++) {
        snake.move(1 / 30);
    }

    assert.equal(snake.segments.length, 5);
    assert.equal(snake.speed, 120);
});

// Checks whether speed returns to normal after boosting.
test("Snake returns to normal speed", () => {
    const snake = new Snake("player1", 100, 100);

    snake.setBoost(true);
    snake.move(0.1);

    snake.setBoost(false);
    snake.move(0.1);

    assert.equal(snake.speed, 120);
});


// Checks whether a pellet is initialized correctly.
test("Pellet stores its properties", () => {
    const pellet = new Pellet("pellet1", 200, 300);

    assert.equal(pellet.id, "pellet1");
    assert.equal(pellet.x, 200);
    assert.equal(pellet.y, 300);
});

// Checks the default pellet value.
test("Pellet has a default value of 1", () => {
    const pellet = new Pellet("pellet1", 200, 300);

    assert.equal(pellet.value, 1);
});

// Checks whether pellets can have different values.
test("Pellet supports custom values", () => {
    const pellet = new Pellet("pellet1", 200, 300, 5);

    assert.equal(pellet.value, 5);
});


// Checks whether a player can join the world.
test("World adds a snake", () => {
    const world = new World();

    world.addSnake("player1");

    assert.equal(world.snakes.size, 1);
    assert.ok(world.snakes.has("player1"));
});

// Checks that duplicate players are not created.
test("World prevents duplicate snakes", () => {
    const world = new World();

    world.addSnake("player1");
    world.addSnake("player1");

    assert.equal(world.snakes.size, 1);
});

// Checks whether a player can be removed.
test("World removes a snake", () => {
    const world = new World();

    world.addSnake("player1");
    world.removeSnake("player1");

    assert.equal(world.snakes.size, 0);
});

// Checks whether food can be created.
test("World spawns a pellet", () => {
    const world = new World();

    const pellet = world.spawnPellet(100, 200);

    assert.equal(world.pellets.size, 1);
    assert.equal(pellet.x, 100);
    assert.equal(pellet.y, 200);
});

// Checks whether the world maintains enough food.
test("World maintains pellet count", () => {
    const world = new World();

    world.maintainPellets();

    assert.equal(world.pellets.size, 200);
});

// Checks whether all snakes can move.
test("World moves snakes", () => {
    const world = new World();

    const snake = world.addSnake("player1");
    const originalX = snake.x;

    world.moveSnakes(1);

    assert.ok(Math.abs(snake.x - originalX - 120) < 0.001);
});

// Checks whether eating removes food and grows the snake.
test("Snake eats a pellet in the world", () => {
    const world = new World();

    const snake = world.addSnake("player1");

    world.spawnPellet(snake.x, snake.y);
    world.checkPelletConsumption();

    assert.equal(world.pellets.size, 0);
    assert.equal(snake.score, 1);
    assert.equal(snake.segments.length, 11);
});

// Checks whether distant pellets remain untouched.
test("Snake cannot eat distant pellets", () => {
    const world = new World();

    const snake = world.addSnake("player1");

    world.spawnPellet(snake.x + 100, snake.y);
    world.checkPelletConsumption();

    assert.equal(world.pellets.size, 1);
    assert.equal(snake.score, 0);
});


// Checks whether grid coordinates are calculated correctly.
test("Grid calculates cell coordinates", () => {
    const grid = new SpatialGrid(50);

    const cell = grid.getCell(120, 175);

    assert.equal(cell.col, 2);
    assert.equal(cell.row, 3);
});

// Checks whether objects can be inserted.
test("Grid inserts an object", () => {
    const grid = new SpatialGrid();

    grid.insert({ x: 100, y: 100 });

    assert.equal(grid.cells.size, 1);
});

// Checks whether nearby objects can be found.
test("Grid finds nearby objects", () => {
    const grid = new SpatialGrid();

    const object = { x: 110, y: 110 };

    grid.insert(object);

    const results = grid.query(100, 100, 20);

    assert.ok(results.includes(object));
});

// Checks whether distant objects are excluded.
test("Grid excludes distant objects", () => {
    const grid = new SpatialGrid();

    grid.insert({ x: 500, y: 500 });

    const results = grid.query(100, 100, 20);

    assert.equal(results.length, 0);
});

// Checks objects across cell boundaries.
test("Grid searches neighboring cells", () => {
    const grid = new SpatialGrid(50);

    const object = { x: 51, y: 25 };

    grid.insert(object);

    const results = grid.query(49, 25, 5);

    assert.ok(results.includes(object));
});

// Checks whether the grid can be cleared.
test("Grid clears all objects", () => {
    const grid = new SpatialGrid();

    grid.insert({ x: 100, y: 100 });
    grid.insert({ x: 200, y: 200 });

    grid.clear();

    assert.equal(grid.cells.size, 0);
});


// Checks whether a snake outside the world is detected.
test("Collision detects world boundary", () => {
    const collision = new Collision();
    const snake = new Snake("player1", -10, 100);

    assert.equal(
        collision.checkBoundary(snake, 2000, 2000),
        true
    );
});

// Checks whether a snake inside the world is safe.
test("Collision allows snakes inside world", () => {
    const collision = new Collision();
    const snake = new Snake("player1", 500, 500);

    assert.equal(
        collision.checkBoundary(snake, 2000, 2000),
        false
    );
});

// Checks whether a snake can hit another snake's body.
test("Collision detects another snake's body", () => {
    const collision = new Collision();

    const snake1 = new Snake("player1", 150, 200);
    const snake2 = new Snake("player2", 200, 200);

    const snakes = new Map([
        [snake1.id, snake1],
        [snake2.id, snake2]
    ]);

    collision.buildGrid(snakes);

    assert.equal(
        collision.checkSnakeCollision(snake1),
        true
    );
});

// Checks whether self-collisions are ignored.
test("Collision ignores own body", () => {
    const collision = new Collision();
    const snake = new Snake("player1", 200, 200);

    const snakes = new Map([
        [snake.id, snake]
    ]);

    collision.buildGrid(snakes);

    assert.equal(
        collision.checkSnakeCollision(snake),
        false
    );
});

// Checks whether distant snakes remain safe.
test("Collision ignores distant snakes", () => {
    const collision = new Collision();

    const snake1 = new Snake("player1", 200, 200);
    const snake2 = new Snake("player2", 800, 800);

    const snakes = new Map([
        [snake1.id, snake1],
        [snake2.id, snake2]
    ]);

    const deaths = collision.detectCollisions(
        snakes, 2000, 2000
    );

    assert.equal(deaths.size, 0);
});

// Checks whether both snakes die in a head-on collision.
test("Collision detects head-to-head collision", () => {
    const collision = new Collision();

    const snake1 = new Snake("player1", 200, 200);
    const snake2 = new Snake("player2", 200, 200);

    const snakes = new Map([
        [snake1.id, snake1],
        [snake2.id, snake2]
    ]);

    const deaths = collision.detectCollisions(
        snakes, 2000, 2000
    );

    assert.equal(deaths.size, 2);
    assert.ok(deaths.has("player1"));
    assert.ok(deaths.has("player2"));
});

// Checks whether dead snakes are ignored.
test("Collision ignores dead snakes", () => {
    const collision = new Collision();

    const snake1 = new Snake("player1", 200, 200);
    const snake2 = new Snake("player2", 200, 200);

    snake2.alive = false;

    const snakes = new Map([
        [snake1.id, snake1],
        [snake2.id, snake2]
    ]);

    const deaths = collision.detectCollisions(
        snakes, 2000, 2000
    );

    assert.equal(deaths.size, 0);
});


// Checks whether a snake can be killed.
test("World kills a snake", () => {
    const world = new World();
    const snake = world.addSnake("player1");

    world.killSnake("player1");

    assert.equal(snake.alive, false);
});

// Checks whether dead snakes drop food.
test("Dead snake drops pellets", () => {
    const world = new World();
    const snake = world.addSnake("player1");

    const length = snake.segments.length;

    world.killSnake("player1");

    assert.equal(world.pellets.size, length);
});

// Checks that a snake cannot die twice.
test("World prevents duplicate deaths", () => {
    const world = new World();

    world.addSnake("player1");

    world.killSnake("player1");
    world.killSnake("player1");

    assert.equal(world.pellets.size, 10);
});

// Checks whether collisions cause player deaths.
test("World processes collision deaths", () => {
    const world = new World();
    const snake = world.addSnake("player1");

    snake.x = -10;

    const deaths = world.checkCollisions();

    assert.ok(deaths.has("player1"));
    assert.equal(snake.alive, false);
});

// Checks whether respawning resets the snake.
test("World respawns a dead snake", () => {
    const world = new World();
    const snake = world.addSnake("player1");

    snake.grow(5);

    world.killSnake("player1");
    world.updateRespawns(3);

    const newSnake = world.snakes.get("player1");

    assert.equal(newSnake.alive, true);
    assert.equal(newSnake.score, 0);
    assert.equal(newSnake.segments.length, 10);
});

// Checks that players cannot respawn too early.
test("World respects respawn delay", () => {
    const world = new World();

    world.addSnake("player1");
    world.killSnake("player1");

    world.updateRespawns(1);

    assert.equal(
        world.snakes.get("player1").alive,
        false
    );
});

// Checks whether disconnected players stay removed.
test("Removed player does not respawn", () => {
    const world = new World();

    world.addSnake("player1");
    world.killSnake("player1");
    world.removeSnake("player1");

    world.updateRespawns(3);

    assert.equal(world.snakes.has("player1"), false);
});

// Checks whether the leaderboard sorts scores.
test("World sorts leaderboard", () => {
    const world = new World();

    const snake1 = world.addSnake("player1");
    const snake2 = world.addSnake("player2");

    snake1.grow(3);
    snake2.grow(10);

    const leaderboard = world.getLeaderboard();

    assert.equal(leaderboard[0].id, "player2");
    assert.equal(leaderboard[1].id, "player1");
});

// Checks whether dead players are excluded.
test("Leaderboard excludes dead snakes", () => {
    const world = new World();

    world.addSnake("player1");
    world.addSnake("player2");

    world.killSnake("player1");

    assert.equal(world.getLeaderboard().length, 1);
});

// Checks whether the world provides a state snapshot.
test("World returns game state", () => {
    const world = new World();

    world.addSnake("player1");
    world.spawnPellet(100, 200);

    const state = world.getState();

    assert.equal(state.width, 2000);
    assert.equal(state.height, 2000);
    assert.equal(state.snakes.length, 1);
    assert.equal(state.pellets.length, 1);
    assert.equal(state.leaderboard.length, 1);
});

// Checks that snapshots do not modify the actual world.
test("World state is an independent snapshot", () => {
    const world = new World();
    const snake = world.addSnake("player1");

    const state = world.getState();

    state.snakes[0].segments[0].x = -999;

    assert.notEqual(snake.segments[0].x, -999);
});


// Checks the initial simulation settings.
test("Simulation initializes correctly", () => {
    const simulation = new Simulation();

    assert.equal(simulation.tickRate, 30);
    assert.equal(simulation.tickNumber, 0);
    assert.equal(simulation.world.pellets.size, 200);
});

// Checks whether players can join.
test("Simulation adds a player", () => {
    const simulation = new Simulation();

    simulation.addPlayer("player1");

    assert.ok(simulation.world.snakes.has("player1"));
});

// Checks whether players can disconnect.
test("Simulation removes a player", () => {
    const simulation = new Simulation();

    simulation.addPlayer("player1");
    simulation.removePlayer("player1");

    assert.equal(
        simulation.world.snakes.has("player1"),
        false
    );
});

// Checks whether player inputs are applied.
test("Simulation applies player input", () => {
    const simulation = new Simulation();
    const snake = simulation.addPlayer("player1");

    simulation.queueInput(
        "player1", Math.PI / 2, true, 1
    );

    simulation.applyInputs();

    assert.equal(snake.targetHeading, Math.PI / 2);
    assert.equal(snake.boosting, true);
});

// Checks whether outdated inputs are ignored.
test("Simulation rejects outdated inputs", () => {
    const simulation = new Simulation();

    simulation.addPlayer("player1");

    simulation.queueInput("player1", 1, false, 5);

    const accepted = simulation.queueInput(
        "player1", 2, false, 3
    );

    assert.equal(accepted, false);
});

// Checks whether invalid inputs are rejected.
test("Simulation rejects invalid inputs", () => {
    const simulation = new Simulation();

    simulation.addPlayer("player1");

    assert.equal(
        simulation.queueInput("player1", NaN, false, 1),
        false
    );
});

// Checks whether only the latest input is applied.
test("Simulation uses latest player input", () => {
    const simulation = new Simulation();
    const snake = simulation.addPlayer("player1");

    simulation.queueInput("player1", 1, false, 1);
    simulation.queueInput("player1", 2, true, 2);

    simulation.applyInputs();

    assert.equal(snake.targetHeading, 2);
    assert.equal(snake.boosting, true);
});

// Checks whether a tick updates the simulation.
test("Simulation advances one tick", () => {
    const simulation = new Simulation();

    const state = simulation.tick();

    assert.equal(simulation.tickNumber, 1);
    assert.equal(state.tick, 1);
});

// Checks whether snakes move during a tick.
test("Simulation moves snakes during tick", () => {
    const simulation = new Simulation();
    const snake = simulation.addPlayer("player1");

    const originalX = snake.x;

    simulation.tick();

    assert.ok(
        Math.abs(snake.x - originalX - 4) < 0.001
    );
});

// Checks whether deaths are included in world updates.
test("Simulation reports player deaths", () => {
    const simulation = new Simulation();
    const snake = simulation.addPlayer("player1");

    snake.x = -100;

    const state = simulation.tick();

    assert.ok(state.deaths.includes("player1"));
    assert.equal(snake.alive, false);
});

// Checks whether networking can receive state updates.
test("Simulation sends state updates", () => {
    const simulation = new Simulation();

    let receivedState = null;

    simulation.setStateUpdateHandler(state => {
        receivedState = state;
    });

    simulation.tick();

    assert.equal(receivedState.tick, 1);
});

// Checks whether the simulation can start and stop.
test("Simulation starts and stops", () => {
    const simulation = new Simulation();

    try {
        simulation.start();

        assert.equal(simulation.running, true);
        assert.notEqual(simulation.timer, null);
    } finally {
        simulation.stop();
    }

    assert.equal(simulation.running, false);
    assert.equal(simulation.timer, null);
});


// Checks whether 10 players can play simultaneously.
test("Simulation supports 10 simultaneous players", () => {
    const simulation = new Simulation();

    for (let i = 0; i < 10; i++) {
        simulation.addPlayer(`player${i}`);
    }

    const state = simulation.tick();

    assert.equal(state.snakes.length, 10);
});

// Checks whether multiple players can submit inputs.
test("Simulation handles multiple player inputs", () => {
    const simulation = new Simulation();

    for (let i = 0; i < 10; i++) {
        simulation.addPlayer(`player${i}`);

        simulation.queueInput(
            `player${i}`, Math.PI / 2, true, 1
        );
    }

    simulation.applyInputs();

    for (const snake of simulation.world.snakes.values()) {
        assert.equal(snake.targetHeading, Math.PI / 2);
        assert.equal(snake.boosting, true);
    }
});

// Checks whether the game runs for 300 ticks.
test("Simulation runs continuously for 300 ticks", () => {
    const simulation = new Simulation();

    for (let i = 0; i < 10; i++) {
        simulation.addPlayer(`player${i}`);
    }

    for (let tick = 0; tick < 300; tick++) {
        simulation.tick();
    }

    assert.equal(simulation.tickNumber, 300);
    assert.equal(simulation.world.snakes.size, 10);

    assert.ok(simulation.world.pellets.size >= 200);
});

// Checks whether duplicate inputs are rejected.
test("Simulation rejects duplicate inputs", () => {
    const simulation = new Simulation();

    simulation.addPlayer("player1");

    simulation.queueInput("player1", 0, false, 1);

    const accepted = simulation.queueInput(
        "player1", 1, true, 1
    );

    assert.equal(accepted, false);
});

// Checks whether unknown players can submit inputs.
test("Simulation rejects unknown player inputs", () => {
    const simulation = new Simulation();

    const accepted = simulation.queueInput(
        "unknown", 0, false, 1
    );

    assert.equal(accepted, false);
});

// Checks whether disconnected player inputs are removed.
test("Simulation clears disconnected player inputs", () => {
    const simulation = new Simulation();

    simulation.addPlayer("player1");
    simulation.queueInput("player1", 0, true, 1);

    simulation.removePlayer("player1");

    assert.equal(simulation.inputQueue.size, 0);
    assert.equal(simulation.lastInputSequence.size, 0);
});

// Checks whether the game state can be serialized.
test("Simulation state supports JSON serialization", () => {
    const simulation = new Simulation();

    simulation.addPlayer("player1");

    const state = simulation.tick();

    const json = JSON.stringify(state);
    const decoded = JSON.parse(json);

    assert.equal(decoded.tick, 1);
    assert.equal(decoded.snakes.length, 1);
    assert.ok(Array.isArray(decoded.pellets));
    assert.ok(Array.isArray(decoded.deaths));
});


// Checks whether overlapping spawn locations are rejected.
test("World rejects overlapping spawn locations", () => {
    const world = new World();

    const existing = new Snake("player1", 500, 500);
    world.snakes.set(existing.id, existing);

    const candidate = new Snake("player2", 500, 500);

    assert.equal(world.isSpawnSafe(candidate), false);
});

// Checks whether distant spawn locations are accepted.
test("World accepts safe spawn locations", () => {
    const world = new World();

    const existing = new Snake("player1", 500, 500);
    world.snakes.set(existing.id, existing);

    const candidate = new Snake("player2", 1000, 1000);

    assert.equal(world.isSpawnSafe(candidate), true);
});

// Checks whether the entire body stays inside the world.
test("World rejects spawn outside boundaries", () => {
    const world = new World();

    const candidate = new Snake("player1", 20, 100);

    assert.equal(world.isSpawnSafe(candidate), false);
});

// Checks whether dead snakes block spawn locations.
test("World ignores dead snakes during spawning", () => {
    const world = new World();

    const existing = new Snake("player1", 500, 500);
    existing.alive = false;

    world.snakes.set(existing.id, existing);

    const candidate = new Snake("player2", 500, 500);

    assert.equal(world.isSpawnSafe(candidate), true);
});

// Checks whether unsuccessful spawning stops safely.
test("World limits spawn attempts", () => {
    const world = new World();

    world.isSpawnSafe = () => false;

    const snake = world.addSnake("player1");

    assert.equal(snake, null);
    assert.equal(world.snakes.size, 0);
});

// Checks whether unsuccessful respawns are retried.
test("World retries unsuccessful respawns", () => {
    const world = new World();

    world.addSnake("player1");
    world.killSnake("player1");

    world.isSpawnSafe = () => false;

    world.updateRespawns(3);

    assert.equal(
        world.snakes.get("player1").alive,
        false
    );

    assert.equal(
        world.respawnTimers.get("player1"),
        1
    );

    world.isSpawnSafe = () => true;

    world.updateRespawns(1);

    assert.equal(
        world.snakes.get("player1").alive,
        true
    );
});


// Checks whether releasing boost preserves accumulated time.
test("Snake preserves accumulated boost time", () => {
    const snake = new Snake("player1", 100, 100);

    snake.setBoost(true);
    snake.move(0.2);

    snake.setBoost(false);
    snake.move(0.1);

    assert.equal(snake.boostTimer, 0.2);
});

// Checks whether repeated boosting still consumes length.
test("Repeated boosting consumes body length", () => {
    const snake = new Snake("player1", 100, 100);

    for (let i = 0; i < 3; i++) {
        snake.setBoost(true);
        snake.move(0.2);

        snake.setBoost(false);
        snake.move(0.1);
    }

    assert.equal(snake.segments.length, 9);
});

// Checks whether normal movement consumes no length.
test("Normal movement does not consume length", () => {
    const snake = new Snake("player1", 100, 100);

    for (let i = 0; i < 300; i++) {
        snake.move(1 / 30);
    }

    assert.equal(snake.segments.length, 10);
    assert.equal(snake.boostTimer, 0);
});

// Checks whether boost consumes length after 15 ticks.
test("Boost consumes length at the correct interval", () => {
    const snake = new Snake("player1", 100, 100);

    snake.setBoost(true);

    for (let i = 0; i < 15; i++) {
        snake.move(1 / 30);
    }

    assert.equal(snake.segments.length, 9);
});
