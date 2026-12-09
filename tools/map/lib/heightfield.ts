/**
 * Regular height grid in local coordinates (east/north metres, heights
 * relative to the map origin). Shared by terrain export and by draping roads
 * and water onto the ground.
 */
export class Heightfield {
  constructor(
    readonly minEast: number,
    readonly minNorth: number,
    readonly spacing: number,
    readonly columns: number,
    readonly rows: number,
    readonly heights: Float32Array,
  ) {}

  static build(
    minEast: number,
    minNorth: number,
    spacing: number,
    columns: number,
    rows: number,
    sample: (east: number, north: number) => number,
  ): Heightfield {
    const heights = new Float32Array(columns * rows);
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < columns; c++) {
        heights[r * columns + c] = sample(minEast + c * spacing, minNorth + r * spacing);
      }
    }
    const field = new Heightfield(minEast, minNorth, spacing, columns, rows, heights);
    field.fillGaps();
    return field;
  }

  at(column: number, row: number): number {
    const c = Math.min(Math.max(column, 0), this.columns - 1);
    const r = Math.min(Math.max(row, 0), this.rows - 1);
    return this.heights[r * this.columns + c] as number;
  }

  /**
   * Height at (east, north) using the same two-triangle split per cell as
   * the game's terrain mesh, so draped geometry sits exactly on the ground.
   */
  sample(east: number, north: number): number {
    const fx = (east - this.minEast) / this.spacing;
    const fy = (north - this.minNorth) / this.spacing;
    const c = Math.min(Math.max(Math.floor(fx), 0), this.columns - 2);
    const r = Math.min(Math.max(Math.floor(fy), 0), this.rows - 2);
    const tx = Math.min(Math.max(fx - c, 0), 1);
    const ty = Math.min(Math.max(fy - r, 0), 1);
    const h00 = this.at(c, r);
    const h10 = this.at(c + 1, r);
    const h01 = this.at(c, r + 1);
    const h11 = this.at(c + 1, r + 1);
    // Cell diagonal runs from (0,0) to (1,1).
    return tx >= ty ? h00 + (h10 - h00) * tx + (h11 - h10) * ty : h00 + (h11 - h01) * tx + (h01 - h00) * ty;
  }

  get min(): number {
    let value = Infinity;
    for (const h of this.heights) value = Math.min(value, h);
    return value;
  }

  get max(): number {
    let value = -Infinity;
    for (const h of this.heights) value = Math.max(value, h);
    return value;
  }

  /** Replace NaN cells (holes in the source data) with the average of valid neighbours. */
  private fillGaps(): void {
    let missing = 0;
    for (const h of this.heights) if (Number.isNaN(h)) missing++;
    if (missing === this.heights.length) throw new Error('Heightfield has no valid samples');

    for (let pass = 0; missing > 0 && pass < 10_000; pass++) {
      const next = this.heights.slice();
      missing = 0;
      for (let r = 0; r < this.rows; r++) {
        for (let c = 0; c < this.columns; c++) {
          const index = r * this.columns + c;
          if (!Number.isNaN(this.heights[index])) continue;
          let sum = 0;
          let count = 0;
          for (const [dc, dr] of [
            [1, 0],
            [-1, 0],
            [0, 1],
            [0, -1],
          ] as const) {
            const cc = c + dc;
            const rr = r + dr;
            if (cc < 0 || rr < 0 || cc >= this.columns || rr >= this.rows) continue;
            const h = this.heights[rr * this.columns + cc] as number;
            if (!Number.isNaN(h)) {
              sum += h;
              count++;
            }
          }
          if (count > 0) next[index] = sum / count;
          else missing++;
        }
      }
      this.heights.set(next);
    }
  }
}
