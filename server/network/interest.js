// each player receives only what is near their head,
// so snapshots are small as the number of snakes and pellets grows

// one tick's world state 
// center: {x, y} of the viewing player
export function filterState(state, playerId, center, radius) {
    const radiusSquared = radius * radius;
    const near = point => {
        const dx = point.x - center.x;
        const dy = point.y - center.y;
        return dx * dx + dy * dy <= radiusSquared;
    };

    return {
        // snake is visible if ANY segment is near (not just the head)
        snakes: state.snakes.filter(
            snake => snake.alive &&
                (snake.id === playerId || snake.segments.some(near))
        ),
        pellets: state.pellets.filter(near)
    };
}
