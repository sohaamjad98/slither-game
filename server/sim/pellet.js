
// Represents a food pellet in the game world.
// Stores its location and nutritional value.

export class Pellet {
    constructor(id, x, y, value = 1) {
        this.id = id;
        this.x = x;
        this.y = y;
        this.value = value;
    }
}
