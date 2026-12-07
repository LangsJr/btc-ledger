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

/**
 * K-step momentum: the return of the last close over the close `window`
 * steps ago. Null until the window is full. A plain return, not a fitted
 * indicator: it asks only whether the asset has actually moved up lately.
 */
export class Momentum {
  private readonly size: number;
  private window: number[] = [];

  constructor(window: number) {
    this.size = window + 1; // need window + 1 closes for a window-step return
  }

  update(x: number): number | null {
    this.window.push(x);
    if (this.window.length > this.size) this.window.shift();
    return this.score;
  }

  get score(): number | null {
    if (this.window.length < this.size) return null;
    const first = this.window[0];
    const last = this.window[this.window.length - 1];
    return first > 0 ? last / first - 1 : null;
  }
}

/**
 * Simple moving average over the last `window` closes. Null until the window
 * is full, so the mean is always a real average over a full window and never
 * a 1-2 value average from the warm-up: a dip signal needs a settled mean.
 */
export class Sma {
  private readonly size: number;
  private window: number[] = [];
  private sum = 0;

  constructor(window: number) {
    this.size = window;
  }

  update(x: number): number | null {
    this.window.push(x);
    this.sum += x;
    if (this.window.length > this.size) this.sum -= this.window.shift()!;
    return this.mean;
  }

  get mean(): number | null {
    return this.window.length < this.size ? null : this.sum / this.size;
  }
}
