// Indicators: an exponential moving average and a rolling-peak tracker.
// All math is plain Number arithmetic (IEEE 754), so the same inputs always
// give the same outputs: the bot is fully deterministic across runs.

/** Exponential moving average over closes, seeded on the first value. */
export class Ema {
  private readonly alpha: number;
  private value: number | null = null;

  constructor(period: number) {
    this.alpha = 2 / (period + 1);
  }

  update(x: number): number {
    this.value = this.value === null ? x : x * this.alpha + this.value * (1 - this.alpha);
    return this.value;
  }

  get current(): number | null {
    return this.value;
  }
}

/** Highest close over the last `size` closes (a fixed-size sliding window). */
export class RollingPeak {
  private readonly size: number;
  private window: number[] = [];

  constructor(size: number) {
    this.size = size;
  }

  update(x: number): number {
    this.window.push(x);
    if (this.window.length > this.size) this.window.shift();
    return this.peak;
  }

  get peak(): number {
    let best = 0;
    for (const x of this.window) if (x > best) best = x;
    return best;
  }
}
