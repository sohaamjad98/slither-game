
// Divides the game world into smaller cells.
// Helps find nearby objects efficiently.
//
// Each point is stored in the cell that contains it. A query for "everything
// within r of (x, y)" then only reads the cells covering that area instead
// of every point in the world. With 50-unit cells and a 10-unit collision
// radius, a query reads at most 4 cells. Cells are kept in a Map keyed by
// "col,row", so only cells that actually contain something use memory and
// the world size does not matter.

export class SpatialGrid {
    constructor(cellSize = 50) {
        this.cellSize = cellSize;
        this.cells = new Map();
    }

    // Converts a world position into grid coordinates.
    getCell(x, y) {
        return {
            col: Math.floor(x / this.cellSize),
            row: Math.floor(y / this.cellSize)
        };
    }

    // Creates a unique key for each grid cell.
    getKey(col, row) {
        return `${col},${row}`;
    }

    // Adds an object to its corresponding grid cell.
    insert(object) {
        const cell = this.getCell(object.x, object.y);
        const key = this.getKey(cell.col, cell.row);

        if (!this.cells.has(key)) {
            this.cells.set(key, []);
        }

        this.cells.get(key).push(object);
    }

    // Finds objects in cells near a given position.
    query(x, y, radius) {
        const results = [];

        const minCell = this.getCell(
            x - radius,
            y - radius
        );

        const maxCell = this.getCell(
            x + radius,
            y + radius
        );

        for (let col = minCell.col; col <= maxCell.col; col++) {
            for (let row = minCell.row; row <= maxCell.row; row++) {
                const key = this.getKey(col, row);

                if (this.cells.has(key)) {
                    results.push(...this.cells.get(key));
                }
            }
        }

        return results;
    }

    // Removes all objects before rebuilding the grid.
    clear() {
        this.cells.clear();
    }
}
