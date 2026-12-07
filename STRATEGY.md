# Strategy: mean reversion — buy the dip, ride the recovery

The score is `final BTC × (1 − worst drawdown)`, so this bot is built to buy
cheap and to give back as little as possible when a dip keeps dipping. It
trades ETH, SOL and RAY against BTC on 15-minute candles, starting from 1 BTC.

## How it decides

Per asset it keeps a 20-step simple moving average of closes.

- **Buy.** When the close falls 1.2% below the mean, the bot buys 100% of
  total holdings. A buy is capped at 95% of the cash actually free, so the
  replay can never reject it for insufficient BTC. There is no trend filter:
  the practice window's dips are the signal, and requiring the mean to sit
  above a longer mean cost entries without improving the score.
- **Sell (take profit).** When the close recovers to 5% above the mean, the
  bot sells the whole position. Selling at the mean itself was tried and
  rejected: it exits too early in a rising market (the pure mean-reversion
  version scored 1.02), so the take-profit sits above the mean and the stop
  and the time exit do the rest.
- **Sell (trailing stop).** When the close drops 4% below its highest close
  since the position opened, the bot sells the whole position immediately —
  a dip that keeps dipping is the failure mode of mean reversion, and the
  stop is what bounds it. The stop fires even inside the minimum hold.
- **Sell (time exit).** When the position has been held 120 steps (~30 hours)
  without recovering, the bot sells and frees the cash for the next dip.
- **Drawdown guard.** When total holdings fall 6% below their running peak,
  the bot sells every position to BTC and stays flat until a dip signal (or
  a recovery to the mean) clears the guard.
- **Never on the last step.** An order decided on the last step does not fill,
  so the bot holds there. Every line is answered, even when the answer is hold.

After a sell the asset re-arms only once the price has recovered to the mean,
so a stop-out cannot buy straight back into the same fall, and a sell is
followed by a 3-step cooldown before the same asset can be bought again.

## Bookkeeping

The bot tracks its own positions exactly with integer math (`BigInt`): it
knows its orders and the next open, so it can compute positions, the BTC
balance and total holdings the same way the replay does. A pending order is
applied when its asset's next line arrives (using that line's open); an order
whose asset shows no candle at the next step is dropped as rejected. All
prices are compared as integers; the mean uses plain floating-point math,
which is deterministic, so two runs give identical decisions on every line.

## Why these parameters

Tuned on the practice window (288 steps, 2026-12-01–2026-12-04) with a local
backtester that replays the house engine exactly, over roughly 1,000
configurations in six grids:

- The 15-minute BTC-ratio returns are mean-reverting (lag-1 autocorrelation
  −0.13 to −0.16), but the dips are small: the per-step standard deviation
  is 0.31–0.46%, and a dip of 1% below a 16-step mean is followed by only
  +0.2–0.5% over the next 4–8 steps — barely the 0.6% round-trip fee. So a
  pure mean-reversion bot that sells at the mean scores only 1.02.
- The winning shape buys the dip and then RIDES the recovery: a 5% take
  profit above the mean, a 4% trailing stop and a 120-step time exit. It
  makes 4 trades in the window: two round trips in RAY, each bought 1.2%
  below its 20-step mean and sold 5–11% higher.
- The chosen config sits on a plateau, not a spike: the final grid's median
  is 1.083, 16 of its 36 configs score above 1.09, and neighbours score
  1.096–1.105 (mean window 16–32, dip 1.0–1.5%, exit 2–8% above the mean).
  A 48-step time exit collapses the score to 0.986 (it sells mid-rally), and
  a 0.5% dip to 1.056 (too many fee-bleeding entries).
- Practice result: **score 1.111 BTC** (final 1.146 BTC, worst drawdown
  3.00%, 4 trades) vs the submitted trend follower's 1.065 (final 1.090,
  drawdown 2.31%, 2 trades), the momentum baseline's 0.621, holding's 1.000
  and an equal-thirds buy-and-hold's 1.054 (final 1.081, drawdown 2.45%).
  On the halves the bot scores 0.998 in the flat first half (steps 0–143)
  and 1.075 in the rallying second half (steps 144–287) — better than the
  trend follower on both (0.982 and 1.039).

## What this replaces

The first submitted version was a trend follower (EMA 8/32, 12-step minimum
hold, 4% trailing stop, 6% drawdown guard): practice score 1.065 BTC, server
dev grade confirmed identical, rank 516 of 4,162 — far outside the 3 paid
places. A retune of ~115 trend-following configurations found nothing better
(more reactive trading loses: the returns are mean-reverting and each trade
costs 0.3%). This version keeps the same guard and stop but buys dips
instead of chasing crosses, which is what the data actually rewards. The EMA
trend-following and momentum-rotation modes remain in the code (`mode: 'ema'`
/ `'rot'`, off by default) as tuning alternatives, not as the submitted
strategy.

## Other modes (off by default, for tuning only)

`BTC_LEDGER_PARAMS` may carry a JSON object overriding any parameter; the
grading sandbox sets no such variable, so the defaults above apply.

- `mode: 'ema'` — the original trend follower: EMA 8/32 with entry/exit
  bands, `entryMode: 'cross'` or `'level'`, `scaleIn`, `rotateMargin`,
  `confirmSteps`.
- `mode: 'rot'` — momentum rotation: hold the single strongest asset by
  K-step return (`momWindow`, `enterScore`, `exitScore`, `topMargin`,
  `strongScore`), or BTC when none clears the entry score.
- Mean-reversion knobs: `mrMeanWindow`, `mrTrendWindow` (0 disables the
  trend filter), `mrDip`, `mrExit`, `mrStopPct`, `mrMaxHold` (0 disables
  the time exit), `mrBuyPct`, `mrMinHold`, `mrCooldown`.
