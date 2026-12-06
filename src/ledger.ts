// Exact integer bookkeeping for positions, BTC balance and pending fills.
// Every amount is a BigInt in pBTC (10^-12 BTC) or in 10^-12 units of an asset,
// mirroring the house engine's rules, so the bot's view of its own holdings
// matches the replay's: a buy spends floor(E * pct / 100) and fills at the
// asset's next open with a 0.3% fee; a sell is fixed in quantity at decision
// time and fills at the next open with the same fee.
//
// One subtlety the bot lives with: the engine fills every pending order at the
// next step's opens before that step's first line is sent, while the bot only
// learns an asset's open when that asset's line arrives. So a fill is applied
// lazily, when its asset's next line arrives (using that line's open), and an
// order whose asset shows no candle at the next step is dropped as rejected.
// Within a step the bot's total-holdings figure can therefore lag the engine's
// by ~0.3% of a pending trade; buy sizes are capped at 95% of available cash
// so that lag can never make the engine reject a buy.

export const STEP_MS = 15 * 60_000;
export const SCALE = 1_000_000_000_000n; // 10^12
export const FEE_NUM = 9970n; // keep 9970/10000 after the 0.3% fee
export const FEE_DEN = 10000n;
export const START_PBTC = 1_000_000_000_000n; // 1 BTC

export type Side = 'buy' | 'sell';

/** An order decided on a line, waiting to fill at the asset's next open. */
export interface PendingOrder {
  asset: string;
  side: Side;
  t: number;
  spend: bigint; // buy: pBTC committed (falls from the balance at the fill)
  qty: bigint; // sell: asset quantity fixed at decision time (10^-12 units)
}

/** value(q, p) = floor(q * p / 10^12): the BTC value of q units at price p. */
export function valueOf(qty: bigint, price: bigint): bigint {
  return (qty * price) / SCALE;
}

export class Ledger {
  balance: bigint = START_PBTC;
  private positions = new Map<string, bigint>();
  private latestClose = new Map<string, bigint>();
  private pending = new Map<string, PendingOrder>();

  /** Quantity held of an asset (0 when none). */
  position(asset: string): bigint {
    return this.positions.get(asset) ?? 0n;
  }

  /** Latest close seen for an asset (undefined before its first line). */
  close(asset: string): bigint | undefined {
    return this.latestClose.get(asset);
  }

  /** Remember this line's close as the asset's latest close. */
  noteClose(asset: string, close: bigint): void {
    this.latestClose.set(asset, close);
  }

  /**
   * Apply (or drop) the pending order for this asset, now that its next line
   * arrived. A fill happens only when this line is exactly one step after the
   * order's line; a later line means the asset had no candle at the next step
   * and the order was rejected. Returns true when an order filled.
   */
  applyFill(asset: string, t: number, open: bigint): boolean {
    const o = this.pending.get(asset);
    if (o === undefined) return false;
    this.pending.delete(asset);
    if (t !== o.t + STEP_MS) return false; // rejected: no candle at the next step
    if (o.side === 'buy') {
      const qty = ((o.spend * FEE_NUM) / FEE_DEN) * SCALE / open;
      if (qty === 0n) return false; // rejected at the fill, takes no BTC
      this.balance -= o.spend;
      this.positions.set(asset, this.position(asset) + qty);
      return true;
    }
    const proceeds = (valueOf(o.qty, open) * FEE_NUM) / FEE_DEN;
    this.balance += proceeds;
    this.positions.set(asset, this.position(asset) - o.qty);
    return true;
  }

  /** Record a buy decided on this line (spend fixed now, fills at next open). */
  recordBuy(asset: string, t: number, spend: bigint): void {
    this.pending.set(asset, { asset, side: 'buy', t, spend, qty: 0n });
  }

  /** Record a sell decided on this line (quantity fixed now, fills at next open). */
  recordSell(asset: string, t: number, qty: bigint): void {
    this.pending.set(asset, { asset, side: 'sell', t, spend: 0n, qty });
  }

  /** BTC committed to buys still waiting to fill. */
  reserved(): bigint {
    let sum = 0n;
    for (const o of this.pending.values()) if (o.side === 'buy') sum += o.spend;
    return sum;
  }

  /** BTC balance free to commit to a new buy. */
  availableCash(): bigint {
    return this.balance - this.reserved();
  }

  /** Total holdings E: BTC balance plus every position at its latest close. */
  totalHoldings(): bigint {
    let e = this.balance;
    for (const [asset, qty] of this.positions) {
      if (qty <= 0n) continue;
      const close = this.latestClose.get(asset);
      if (close !== undefined) e += valueOf(qty, close);
    }
    return e;
  }
}
