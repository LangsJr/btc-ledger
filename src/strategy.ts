// Strategy: mean reversion — buy the dip below a short-term mean, then ride
// the recovery with a trailing stop and a maximum hold, under a portfolio
// drawdown guard.
//
// The score is final BTC times (1 - worst drawdown), so the bot is built to
// buy cheap and to give back as little as possible when a dip keeps dipping:
//   - Per asset, a 20-step simple moving average of closes. While flat, the
//     bot buys 100% of total holdings when the close falls 1.2% below the
//     mean: the dip. No trend filter — the practice window's dips are the
//     signal, and the trend filter cost entries.
//   - It sells the whole position when the close recovers to 5% above the
//     mean, when the close drops 4% below its peak since entry (trailing
//     stop), or when the position has been held 120 steps (time exit).
//     Selling at the mean itself exits too early in a rising market, so the
//     take-profit sits above the mean and the stop and time exit do the rest.
//   - After a sell the asset re-arms only once the price has recovered to
//     the mean, so a stop-out cannot buy straight back into the same fall.
//   - Portfolio guard: when total holdings fall 6% below their running peak,
//     the bot sells every position to BTC and stays flat until a dip signal
//     (or a recovery to the mean) clears the guard.
//   - No trade is ever decided on the last step (an order there does not fill).
//   - Every line is answered, even when the answer is hold.
//
// Tuning knobs: the defaults below are the tuned values (grid-searched over
// ~1,000 configurations on the practice window; the chosen config sits on a
// plateau — neighbours score 1.08-1.11, median of the final grid 1.083).
// BTC_LEDGER_PARAMS may carry a JSON object overriding any of them (used only
// for offline tuning; the grading sandbox sets no such variable, so the
// defaults apply). The EMA trend-following and momentum-rotation modes from
// the first version remain in the file (mode 'ema' / 'rot') but are not the
// submitted strategy.

import { Ema, Momentum, RollingPeak, Sma } from './indicators.ts';
import { Ledger, STEP_MS, valueOf } from './ledger.ts';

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
  entryMode: 'cross' | 'level'; // 'cross': buy only on a fresh fast-over-slow cross
  // (the old gate: after a sell the asset needs a new cross to re-arm, so in a
  // sustained rally a stop-out locks the bot out for the rest of the trend).
  // 'level': buy whenever the fast EMA sits above the slow one by the entry
  // band, so the bot can re-enter a rally it was stopped out of.
  cooldownSteps: number; // after a sell, wait this many steps before buying
  // the same asset again (stops level entry from buying straight back into
  // the move that just stopped it out)
  scaleIn: boolean; // when holding a partial position and the trend strengthens
  // past strongTrend, top the position up toward maxAssetPct
  rotateMargin: number; // 0 disables: when holding this asset while another
  // asset's trend strength exceeds this one's by more than this, and there is
  // too little free cash to buy the stronger asset, sell this one to free cash
  momWindow: number; // steps for the momentum return (rot mode)
  enterScore: number; // rot mode: buy when the top asset's momentum exceeds this
  exitScore: number; // rot mode: sell when the held asset's momentum falls below this
  strongScore: number; // rot mode: momentum at or above this buys the strong size
  topMargin: number; // rot mode: switch to another asset only when its momentum
  // beats the held asset's by more than this
  confirmSteps: number; // 0 disables: buy only after the fast EMA has sat
  // above the slow one by the entry band for this many consecutive lines.
  // In flat noise the EMAs flip back and forth, so the streak rarely
  // completes and the bot stays in BTC; in a real rally it persists and the
  // bot enters. Applies in both entry modes.
  mode: 'ema' | 'rot' | 'mr'; // 'ema': the EMA trend follower. 'rot':
  // momentum rotation — hold the single strongest asset by K-step return (or
  // BTC when no asset clears the entry score), switching when the ranking
  // flips by more than topMargin. 'mr': mean reversion — buy the dip below a
  // short-term mean, sell when the price recovers to the mean, with a
  // trailing stop from the peak since entry and a maximum hold.
  mrMeanWindow: number; // SMA window for the mean the dip is measured against
  mrTrendWindow: number; // 0 disables: SMA window for the trend filter; the
  // mean must sit above this longer mean (an uptrend) for a dip buy
  mrDip: number; // buy when close < mean * (1 - mrDip)
  mrExit: number; // sell when close >= mean * (1 + mrExit)
  mrStopPct: number; // trailing stop: sell when close < peakSinceEntry * (1 - mrStopPct)
  mrMaxHold: number; // 0 disables: sell once held this many steps
  mrBuyPct: number; // percent of total holdings to buy on a dip
  mrMinHold: number; // mr exits wait this many steps after a buy (the
  // trailing stop still exits immediately)
  mrCooldown: number; // after a sell, wait this many steps before buying the
  // same asset again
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
  entryMode: 'cross',
  cooldownSteps: 3,
  scaleIn: false,
  rotateMargin: 0,
  mode: 'mr',
  momWindow: 6,
  enterScore: 0.004,
  exitScore: 0.0,
  strongScore: 0.01,
  topMargin: 0.002,
  confirmSteps: 0,
  mrMeanWindow: 20,
  mrTrendWindow: 0,
  mrDip: 0.012,
  mrExit: 0.05,
  mrStopPct: 0.04,
  mrMaxHold: 120,
  mrBuyPct: 100,
  mrMinHold: 2,
  mrCooldown: 3,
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
  momentum: Momentum;
  prevFast: number | null;
  prevSlow: number | null;
  peak: RollingPeak;
  armed: boolean;
  boughtStep: number; // step index of the last buy decision (-1 when flat)
  soldStep: number; // step index of the last sell decision (-1 when never sold)
  strength: number | null; // (fast - slow) / slow at the last line, for rotation
  momScore: number | null; // K-step momentum return at the last line
  upStreak: number; // consecutive lines with fast above slow by the entry band
  mean: Sma; // mr mode: short-term mean the dip is measured against
  trendMean: Sma | null; // mr mode: longer mean for the uptrend filter (null when disabled)
  meanValue: number | null; // this line's mean (null until the window is full)
  peakSinceEntry: number; // highest close since the current position opened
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
        momentum: new Momentum(this.config.momWindow),
        prevFast: null,
        prevSlow: null,
        peak: new RollingPeak(this.config.peakWindow),
        armed: true, // armed at the start; a sell disarms until a fresh cross up
        boughtStep: -1,
        soldStep: -1,
        strength: null,
        momScore: null,
        upStreak: 0,
        mean: new Sma(this.config.mrMeanWindow),
        trendMean:
          this.config.mrTrendWindow > 0 ? new Sma(this.config.mrTrendWindow) : null,
        meanValue: null,
        peakSinceEntry: 0,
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
    const strength = (fast - slow) / slow;
    state.strength = strength;
    state.momScore = state.momentum.update(closeNum);
    // Mean-reversion indicators: the short-term mean the dip is measured
    // against, and the longer mean for the uptrend filter.
    state.meanValue = state.mean.update(closeNum);
    const trendValue = state.trendMean === null ? null : state.trendMean.update(closeNum);
    // Highest close since the current position opened: the trailing stop's
    // reference. It resets while flat, and starts tracking on the first held
    // line after a buy fills (the fill is applied above, before this line).
    if (this.ledger.position(line.asset) > 0n) {
      state.peakSinceEntry = Math.max(state.peakSinceEntry, closeNum);
    } else {
      state.peakSinceEntry = 0;
    }
    // Trend confirmation streak: how long the fast EMA has sat above the
    // slow one by the entry band without a break.
    state.upStreak = fast > slow * (1 + cfg.bandIn) ? state.upStreak + 1 : 0;
    this.ledger.noteClose(line.asset, close);

    // 3. Total holdings, running peak, current drawdown.
    const holdings = this.ledger.totalHoldings();
    if (holdings > this.peakHoldings) this.peakHoldings = holdings;
    const drawdown =
      this.peakHoldings > 0n ? Number(this.peakHoldings - holdings) / Number(this.peakHoldings) : 0;
    const top = this.topMomentum();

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
    // fresh cross up clears it — or, in level mode, until the trend is up
    // again, so the guard does not lock the bot out of a rally it was
    // stopped out of (the sell cooldown still paces the re-entry).
    const guardCleared =
      crossedUp ||
      (cfg.entryMode === 'level' && fast > slow * (1 + cfg.bandIn)) ||
      (cfg.mode === 'rot' && top !== null && top.score > cfg.enterScore) ||
      (cfg.mode === 'mr' &&
        state.meanValue !== null &&
        // A dip signal clears the guard — and so does a recovery to the mean.
        // In a crash the mean falls fast and the price can sit above it for
        // a long time, so a dip-only clear would leave the bot in BTC for
        // the rest of the window and miss the recovery. Clearing re-arms the
        // asset; it does not buy — a buy still needs a dip below the mean.
        ((closeNum < state.meanValue * (1 - cfg.mrDip) &&
          (trendValue === null || state.meanValue > trendValue)) ||
          closeNum >= state.meanValue));
    if (this.guardActive) {
      if (guardCleared) {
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

    // Rotation mode: the EMA holding/flat logic below is skipped; the
    // momentum score decides entry, exit and rotation instead.
    if (cfg.mode === 'rot') {
      return this.decideRot(line, state, holdings, stepIndex, peak, close, closeNum, top);
    }

    // Mean-reversion mode: the EMA holding/flat logic below is skipped; the
    // dip below the mean decides entry, the recovery to the mean (or the
    // trailing stop, or the maximum hold) decides the exit.
    if (cfg.mode === 'mr') {
      return this.decideMr(line, state, holdings, stepIndex, closeNum, trendValue);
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
      // Rotation: when another asset the bot does not hold trends much
      // stronger than this one, and there is too little free cash to buy it,
      // sell this position to free the cash (only once the minimum hold has
      // passed, so a fresh entry is not flipped straight out again).
      if (
        cfg.rotateMargin > 0 &&
        stepIndex - state.boughtStep >= cfg.minHoldSteps &&
        this.ledger.availableCash() < (holdings * 20n) / 100n
      ) {
        let bestOther = -Infinity;
        for (const [name, s] of this.assets) {
          if (name === line.asset || s.strength === null) continue;
          if (this.ledger.position(name) > 0n) continue; // already held: no need to rotate into it
          if (s.strength > cfg.bandIn && s.strength > bestOther) bestOther = s.strength;
        }
        if (bestOther - strength > cfg.rotateMargin) {
          state.armed = false;
          return this.sellAll(line, state);
        }
      }
      // Scale-in: a partial position in a strengthening trend tops up toward
      // the per-asset cap, so a moderate entry can grow into a full one.
      if (cfg.scaleIn && strength >= cfg.strongTrend) {
        const posVal = valueOf(held, close);
        const target = (holdings * BigInt(cfg.maxAssetPct)) / 100n;
        if (target > posVal) {
          let pct = Number(((target - posVal) * 100n) / holdings);
          if (pct >= 20) {
            const available = this.ledger.availableCash();
            const maxSpend = (available * BigInt(cfg.cashCapPct)) / 100n;
            const wanted = (holdings * BigInt(pct)) / 100n;
            if (wanted > maxSpend) pct = Number((maxSpend * 100n) / holdings);
            if (pct >= 20) {
              const spend = (holdings * BigInt(pct)) / 100n;
              if (spend > 0n) {
                this.ledger.recordBuy(line.asset, line.t, spend);
                return { action: 'buy', pct };
              }
            }
          }
        }
      }
      return { action: 'hold' };
    }

    // 7. Flat: a fresh cross up re-arms; while armed and trending up, buy.
    // In level mode the cross gate is gone: the bot buys whenever the trend
    // is up, once the sell cooldown has passed, so it can re-enter a rally.
    // Either way, a confirmation streak is required when confirmSteps is set.
    if (state.upStreak < cfg.confirmSteps) return { action: 'hold' };
    if (cfg.entryMode === 'level') {
      const cooledDown =
        state.soldStep === -1 || stepIndex - state.soldStep >= cfg.cooldownSteps;
      if (!cooledDown || fast <= slow * (1 + cfg.bandIn)) return { action: 'hold' };
    } else {
      if (crossedUp) state.armed = true;
      if (!state.armed || fast <= slow * (1 + cfg.bandIn)) return { action: 'hold' };
      // A sell (stop, trend exit or guard) paces the next buy even in cross
      // mode, so a guard sell cannot buy straight back into the falling
      // market on the next asset's line; the fresh cross alone is not enough.
      if (state.soldStep !== -1 && stepIndex - state.soldStep < cfg.cooldownSteps) {
        return { action: 'hold' };
      }
    }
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

  /**
   * Mean-reversion mode: buy the dip below the short-term mean (only while
   * the mean sits above the longer mean, i.e. in an uptrend — a dip in a
   * downtrend is a falling knife, not a bargain), sell when the price
   * recovers to the mean, on a trailing stop from the peak since entry, or
   * when the maximum hold expires. After a sell the asset re-arms only once
   * the price has recovered to the mean, so it cannot buy straight back into
   * the move that just stopped it out.
   */
  private decideMr(
    line: Candle,
    state: AssetState,
    holdings: bigint,
    stepIndex: number,
    closeNum: number,
    trendValue: number | null,
  ): Decision {
    const cfg = this.config;
    const held = this.ledger.position(line.asset);
    const mean = state.meanValue;
    if (mean === null) return { action: 'hold' }; // mean not settled yet

    if (held > 0n) {
      // Trailing stop from the peak since entry: fires immediately, even
      // inside the minimum hold — a dip that keeps dipping is the failure
      // mode of mean reversion, and the stop is what bounds it.
      if (closeNum < state.peakSinceEntry * (1 - cfg.mrStopPct)) {
        state.armed = false;
        return this.sellAll(line, state);
      }
      if (stepIndex - state.boughtStep >= cfg.mrMinHold) {
        // Take profit: the price recovered to (or above) the mean.
        if (closeNum >= mean * (1 + cfg.mrExit)) {
          state.armed = false;
          return this.sellAll(line, state);
        }
        // Time exit: the recovery never came; free the cash for the next dip.
        if (cfg.mrMaxHold > 0 && stepIndex - state.boughtStep >= cfg.mrMaxHold) {
          state.armed = false;
          return this.sellAll(line, state);
        }
      }
      return { action: 'hold' };
    }

    // Flat: re-arm only once the price has recovered to the mean.
    if (!state.armed) {
      if (closeNum >= mean) state.armed = true;
      else return { action: 'hold' };
    }
    // Trend filter: only buy dips while the mean sits above the longer mean.
    if (trendValue !== null && mean <= trendValue) return { action: 'hold' };
    if (closeNum >= mean * (1 - cfg.mrDip)) return { action: 'hold' };
    const cooledDown = state.soldStep === -1 || stepIndex - state.soldStep >= cfg.mrCooldown;
    if (!cooledDown) return { action: 'hold' };
    let pct = cfg.mrBuyPct;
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
    state.boughtStep = stepIndex + 1; // fills at the next step
    return { action: 'buy', pct };
  }

  /**
   * Rotation mode: hold the single strongest asset by K-step momentum return,
   * or BTC when no asset clears the entry score. Exits on a trailing stop, on
   * momentum falling below the exit score, or when another asset the bot does
   * not hold beats the held one by more than topMargin; entries only into the
   * top asset, after the sell cooldown.
   */
  private decideRot(
    line: Candle,
    state: AssetState,
    holdings: bigint,
    stepIndex: number,
    peak: number,
    close: bigint,
    closeNum: number,
    top: { asset: string; score: number } | null,
  ): Decision {
    const cfg = this.config;
    const held = this.ledger.position(line.asset);
    const momScore = state.momScore;

    if (held > 0n) {
      if (closeNum < peak * (1 - cfg.stopPct)) {
        state.armed = false;
        return this.sellAll(line, state);
      }
      if (
        momScore !== null &&
        momScore < cfg.exitScore &&
        stepIndex - state.boughtStep >= cfg.minHoldSteps
      ) {
        state.armed = false;
        return this.sellAll(line, state);
      }
      if (
        momScore !== null &&
        top !== null &&
        top.asset !== line.asset &&
        top.score - momScore > cfg.topMargin &&
        stepIndex - state.boughtStep >= cfg.minHoldSteps
      ) {
        state.armed = false;
        return this.sellAll(line, state);
      }
      return { action: 'hold' };
    }

    // Flat: only the top asset, only above the entry score, only cooled down.
    if (momScore === null || top === null || top.asset !== line.asset) return { action: 'hold' };
    if (momScore <= cfg.enterScore) return { action: 'hold' };
    const cooledDown = state.soldStep === -1 || stepIndex - state.soldStep >= cfg.cooldownSteps;
    if (!cooledDown) return { action: 'hold' };
    let pct = momScore >= cfg.strongScore ? cfg.buyPctStrong : cfg.buyPctModerate;
    if (pct > cfg.maxAssetPct) pct = cfg.maxAssetPct;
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
    state.boughtStep = stepIndex + 1;
    return { action: 'buy', pct };
  }

  /** The asset with the highest K-step momentum score at its last line. */
  private topMomentum(): { asset: string; score: number } | null {
    let best: { asset: string; score: number } | null = null;
    for (const [name, s] of this.assets) {
      if (s.momScore === null) continue;
      if (best === null || s.momScore > best.score) best = { asset: name, score: s.momScore };
    }
    return best;
  }

  private sellAll(line: Candle, state: AssetState): Decision {
    // Sell 100%: the engine sells the whole position whenever the amount
    // asked for is at least the position, so this always closes it.
    const qty = this.ledger.position(line.asset);
    if (qty <= 0n) return { action: 'hold' };
    this.ledger.recordSell(line.asset, line.t, qty);
    state.boughtStep = -1;
    state.soldStep = this.seenSteps.size - 1; // the current line's step index
    return { action: 'sell', pct: 100 };
  }
}

// Re-exported for the entrypoint's line reader.
export { STEP_MS };
