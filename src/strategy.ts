// Strategy: trend following with a trailing stop and a portfolio drawdown guard.
//
// The score is final BTC times (1 - worst drawdown), so the bot is built to
// ride real trends and to give back as little as possible when one turns:
//   - Per asset, a short EMA over a long EMA of closes. A fresh cross up arms
//     the asset; while armed and the short EMA sits above the long one, the
//     bot buys, sizing by how strong the trend is.
//   - It sells the whole position when the short EMA falls back below the long
//     one, or when the close drops a set percent below its recent peak
//     (trailing stop). After a sell the asset needs a fresh cross up to re-arm,
//     so a whipsaw cannot buy it straight back.
//   - Portfolio guard: when total holdings fall a set percent below their
//     running peak, the bot sells every position to BTC and stays flat until a
//     fresh cross up clears the guard.
//   - No trade is ever decided on the last step (an order there does not fill).
//   - Every line is answered, even when the answer is hold.
//
// Tuning knobs: the defaults below are the tuned values. BTC_LEDGER_PARAMS
// may carry a JSON object overriding any of them (used only for offline
// tuning; the grading sandbox sets no such variable, so the defaults apply).

import { Ema, RollingPeak } from './indicators.ts';
import { Ledger, STEP_MS } from './ledger.ts';

export interface StrategyConfig {
  emaFast: number;
  emaSlow: number;
  peakWindow: number;
  stopPct: number; // trailing stop: sell when close < peak * (1 - stopPct)
  guardPct: number; // portfolio drawdown guard: sell all when E < peak * (1 - guardPct)
  strongTrend: number; // (fast - slow) / slow >= strongTrend -> buy the strong size
  buyPctStrong: number; // percent of total holdings to buy on a strong trend
  buyPctModerate: number; // percent of total holdings to buy on a moderate trend
  cashCapPct: number; // cap an intended buy at this percent of available cash
  totalSteps: number; // steps in the window; the last step never trades
  bandIn: number; // hysteresis on entry: buy needs fast > slow * (1 + bandIn).
  // Small (0.002): the practice trends separate the EMAs by well under 1%,
  // so a 1% entry band waits until step ~231 and misses the move.
  bandOut: number; // hysteresis on exit: trend exit needs fast < slow * (1 - bandOut).
  // Wider than bandIn: exits should need a real reversal, not noise.
  minHoldSteps: number; // trend exits wait this many steps after a buy (the trailing
  // stop and the drawdown guard still exit immediately)
  maxAssetPct: number; // cap on one buy's percent of total holdings
}

export const DEFAULT_CONFIG: StrategyConfig = {
  emaFast: 8,
  emaSlow: 32,
  peakWindow: 24,
  stopPct: 0.04,
  guardPct: 0.06,
  strongTrend: 0.02,
  buyPctStrong: 100,
  buyPctModerate: 50,
  cashCapPct: 95,
  totalSteps: 288,
  bandIn: 0.003,
  bandOut: 0.01,
  minHoldSteps: 12,
  maxAssetPct: 100,
};

export function loadConfig(): StrategyConfig {
  try {
    const raw = process.env.BTC_LEDGER_PARAMS;
    if (!raw) return { ...DEFAULT_CONFIG };
    const over = JSON.parse(raw) as Partial<StrategyConfig>;
    return { ...DEFAULT_CONFIG, ...over };
  } catch {
    return { ...DEFAULT_CONFIG };
  }
}

export type Decision = { action: 'hold' } | { action: 'buy'; pct: number } | { action: 'sell'; pct: number };

interface Candle {
  asset: string;
  t: number;
  open: string;
  close: string;
}

interface AssetState {
  emaFast: Ema;
  emaSlow: Ema;
  prevFast: number | null;
  prevSlow: number | null;
  peak: RollingPeak;
  armed: boolean;
  boughtStep: number; // step index of the last buy decision (-1 when flat)
}

export class Strategy {
  private readonly config: StrategyConfig;
  private readonly ledger = new Ledger();
  private readonly assets = new Map<string, AssetState>();
  private readonly seenSteps = new Set<number>();
  private peakHoldings = 0n;
  private guardActive = false;

  constructor(config: StrategyConfig = loadConfig()) {
    this.config = config;
  }

  private stateFor(asset: string): AssetState {
    let s = this.assets.get(asset);
    if (s === undefined) {
      s = {
        emaFast: new Ema(this.config.emaFast),
        emaSlow: new Ema(this.config.emaSlow),
        prevFast: null,
        prevSlow: null,
        peak: new RollingPeak(this.config.peakWindow),
        armed: true, // armed at the start; a sell disarms until a fresh cross up
        boughtStep: -1,
      };
      this.assets.set(asset, s);
    }
    return s;
  }

  decide(line: Candle): Decision {
    const cfg = this.config;
    const open = BigInt(line.open);
    const close = BigInt(line.close);
    const closeNum = Number(close);
    const state = this.stateFor(line.asset);

    // 1. Settle the pending order for this asset, if its fill step arrived.
    this.ledger.applyFill(line.asset, line.t, open);

    // 2. Update this asset's indicators with the new close.
    state.prevFast = state.emaFast.current;
    state.prevSlow = state.emaSlow.current;
    const fast = state.emaFast.update(closeNum);
    const slow = state.emaSlow.update(closeNum);
    const peak = state.peak.update(closeNum);
    this.ledger.noteClose(line.asset, close);

    // 3. Total holdings, running peak, current drawdown.
    const holdings = this.ledger.totalHoldings();
    if (holdings > this.peakHoldings) this.peakHoldings = holdings;
    const drawdown =
      this.peakHoldings > 0n ? Number(this.peakHoldings - holdings) / Number(this.peakHoldings) : 0;

    // 4. Never trade on the last step: an order decided there does not fill.
    this.seenSteps.add(line.t);
    if (this.seenSteps.size >= cfg.totalSteps) return { action: 'hold' };

    const held = this.ledger.position(line.asset);
    // A fresh cross up is the fast EMA moving above the slow one by more than
    // the entry band; the band keeps a cross from counting while the two EMAs
    // are still touching, so noise cannot flip the signal.
    const crossedUp =
      state.prevFast !== null &&
      state.prevSlow !== null &&
      state.prevFast <= state.prevSlow * (1 + cfg.bandIn) &&
      fast > slow * (1 + cfg.bandIn);
    const stepIndex = this.seenSteps.size - 1;

    // 5. Portfolio drawdown guard: sell everything to BTC, stay flat until a
    // fresh cross up clears it.
    if (this.guardActive) {
      if (crossedUp) {
        this.guardActive = false;
        state.armed = true;
      } else if (held > 0n) {
        return this.sellAll(line, state);
      } else {
        return { action: 'hold' };
      }
    } else if (drawdown >= cfg.guardPct) {
      this.guardActive = true;
      if (held > 0n) return this.sellAll(line, state);
      return { action: 'hold' };
    }

    // 6. Holding: exit on a trailing stop, or on a trend exit once the
    // position has been held long enough to ride out one-step noise. The
    // trend exit is a level condition (fast below slow by more than the band),
    // not a fresh cross, so it still fires after the minimum hold expires.
    if (held > 0n) {
      if (closeNum < peak * (1 - cfg.stopPct)) {
        state.armed = false;
        return this.sellAll(line, state);
      }
      if (fast < slow * (1 - cfg.bandOut) && stepIndex - state.boughtStep >= cfg.minHoldSteps) {
        state.armed = false;
        return this.sellAll(line, state);
      }
      return { action: 'hold' };
    }

    // 7. Flat: a fresh cross up re-arms; while armed and trending up, buy.
    if (crossedUp) state.armed = true;
    if (!state.armed || fast <= slow * (1 + cfg.bandIn)) return { action: 'hold' };
    const strength = (fast - slow) / slow;
    let pct = strength >= cfg.strongTrend ? cfg.buyPctStrong : cfg.buyPctModerate;
    if (pct > cfg.maxAssetPct) pct = cfg.maxAssetPct;
    // Cap the spend at a share of the cash actually free, so the engine can
    // never reject the buy for insufficient BTC (its own holdings figure can
    // sit a fraction below this bot's while fills are still settling).
    const available = this.ledger.availableCash();
    const maxSpend = (available * BigInt(cfg.cashCapPct)) / 100n;
    const wanted = (holdings * BigInt(pct)) / 100n;
    if (wanted > maxSpend) {
      pct = Number((maxSpend * 100n) / holdings);
      if (pct < 20) return { action: 'hold' };
    }
    const spend = (holdings * BigInt(pct)) / 100n;
    if (spend <= 0n) return { action: 'hold' };
    this.ledger.recordBuy(line.asset, line.t, spend);
    // The buy fills at the NEXT step, so the minimum hold counts from there:
    // recording the decision step would let the trend exit fire one step
    // early, after only minHoldSteps - 1 steps of actually holding.
    state.boughtStep = stepIndex + 1;
    return { action: 'buy', pct };
  }

  private sellAll(line: Candle, state: AssetState): Decision {
    // Sell 100%: the engine sells the whole position whenever the amount
    // asked for is at least the position, so this always closes it.
    const qty = this.ledger.position(line.asset);
    if (qty <= 0n) return { action: 'hold' };
    this.ledger.recordSell(line.asset, line.t, qty);
    state.boughtStep = -1;
    return { action: 'sell', pct: 100 };
  }
}

// Re-exported for the entrypoint's line reader.
export { STEP_MS };
