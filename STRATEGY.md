# Strategy: mean reversion with a bounce confirmation — buy the turn, not the knife

The score is `final BTC × (1 − worst drawdown)`, so this bot is built to buy
cheap and to give back as little as possible when a dip keeps dipping. It
trades ETH, SOL and RAY against BTC on 15-minute candles, starting from 1 BTC.

## How it decides

Per asset it keeps a 20-step simple moving average of closes.

- **Buy.** When the close falls 1.0% below the mean AND the last step ticked
  up from the previous close, the bot buys 100% of total holdings. The dip
  alone is not the signal — the up-tick is. Buying the dip itself (the v2
  rule) pays a lower entry on paper but buys into falls that keep falling;
  waiting for the first up-tick buys the turn, not the knife. On the practice
  window the bounce enters the second RAY round trip at a lower open than v2
  did, and exits the first one at a higher open, which is where the extra
  +0.007 of score comes from. The up-tick needs no minimum size
  (`bounceMinUp` 0): requiring a 0.1% up-step, or a V-shape (the step before
  the bounce down as well), filters out one of the two round trips and scores
  worse. A buy is capped at 95% of the cash actually free, so the replay can
  never reject it for insufficient BTC. There is no trend filter: the
  practice window's dips are the signal, and requiring the mean to sit above
  a longer mean cost entries without improving the score.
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
backtester that replays the house engine exactly. The search started from
what the optimal schedule looks like, then tested every family of rule that
could reproduce it causally:

- An offline dynamic-programming search over the practice window (work dir,
  not in the bot) finds the hindsight-optimal schedule: final 1.440 BTC,
  score 1.432, drawdown 0.59%, 47 trades — essentially the leaderboard top
  (1.4295). Its trades are mostly RAY, held 2–22 steps, and 22 of its 25
  buys follow a down step: the optimal buys dips, not breakouts. But the
  optimal is foresight: an online follower that copies the DP position with
  a 2-step lag scores 0.98, and a burst-momentum rule that buys a K-step
  rise scores 0.99 — the bursts are 2–5 steps long and the 1-step fill lag
  eats them. The optimal's small trades are not predictable; only its big
  swings are, and those are the dips.
- The families that were tried and rejected: fast EMA crossovers (best
  1.062, 1 trade), tight mean reversion against a 6–12-step mean (best
  1.037 over 1,080 configs), plain mean reversion at dip 1.2% with no
  confirmation (v2, 1.111). The 15-minute BTC-ratio returns are
  mean-reverting (lag-1 autocorrelation −0.13 to −0.16), but the dips are
  small: the per-step standard deviation is 0.31–0.46%, and a dip of 1%
  below a 16-step mean is followed by only +0.2–0.5% over the next 4–8
  steps — barely the 0.6% round-trip fee. So a bot that sells at the mean
  scores only 1.02. The winning shape buys the dip and then RIDES the
  recovery: a 5% take profit above the mean, a 4% trailing stop and a
  120-step time exit.
- The bounce entry was grid-searched over 40 configurations (dip 0.4–2.0%,
  minimum up-tick 0–0.3%, V-shape on/off) and the exits over 81 more. The
  chosen config (dip 1.0%, any up-tick) sits on a plateau, not a spike: dip
  0.6–1.2% with no minimum up-tick all score 1.118642 with the same 4
  trades, and the exit/stop/max-hold neighbours agree (a 48-step time exit
  collapses the score to 0.986 — it sells mid-rally; a 0.5% dip to 1.056 —
  too many fee-bleeding entries). The single best point in the grid (dip
  0.8%, 0.1% up-tick, 1.118820) was deliberately NOT chosen: it is a lone
  point whose neighbours drop to 0.965–1.078, i.e. a knife edge, and it is
  only 0.0002 better than the plateau.
- Practice result: **score 1.118642 BTC** (final 1.153189 BTC, worst drawdown
  2.9957%, 4 trades: two RAY round trips) vs v2's 1.111352 (final 1.145676,
  drawdown 2.9958%, 4 trades), the trend follower's 1.065 (final 1.090,
  drawdown 2.31%, 2 trades), the momentum baseline's 0.621, holding's 1.000
  and an equal-thirds buy-and-hold's 1.054 (final 1.081, drawdown 2.45%).
  On the halves the bot scores 0.997 in the first half (steps 0–143) and
  1.078 in the second half (steps 144–287), vs v2's 0.998 and 1.075. The
  first-half figure is a split artifact, not a loss: the half-window cut
  falls mid-trade (the first RAY round trip completes at step 170) and the
  bounce's entry is one step later than v2's, so at the cut it is marked
  slightly lower; in the completed trade the bounce is ahead (it sells one
  step later at a higher open). The second half is strictly better.

## What this replaces

The second submitted version was plain mean reversion (SMA 20, buy 100% at
1.2% below the mean, sell at 5% above the mean / 4% trailing stop / 120-step
max hold, 6% drawdown guard): practice score 1.111352 BTC, server dev grade
not yet published at the time of this build. This version keeps the same
mean, exits and guard and adds one condition to the entry — the price must
have ticked up — because the data rewards buying the turn, not the knife.
The first submitted version was a trend follower (EMA 8/32, 12-step minimum
hold, 4% trailing stop, 6% drawdown guard): practice score 1.065 BTC, server
dev grade confirmed identical, rank 516 of 4,162 — far outside the 3 paid
places. A retune of ~115 trend-following configurations found nothing better
(more reactive trading loses: the returns are mean-reverting and each trade
costs 0.3%). The EMA trend-following, momentum-rotation and plain
mean-reversion modes remain in the code (`mode: 'ema'` / `'rot'` / `'mr'`,
off by default) as tuning alternatives, not as the submitted strategy.

## Falsifiers — when this would fail

- The final window (2026-12-11–2026-12-14) is unseen. The bot makes only
  two round trips in the practice window, so if the final window has no RAY
  dip of at least 1% below its 20-step mean followed by a recovery, the bot
  may make no trades at all and score 1.000. The risk is inactivity, not
  losses: the 6% guard and the 4% trailing stop bound the downside, and the
  worst practice drawdown is 3.0%.
- If the final window trends down instead of recovering, the bounce entries
  will fire on dips that keep dipping and the trailing stop will cut them at
  ~4% each; two such stop-outs cost roughly the round-trip fee plus the
  stop, ~5% of holdings.
- The edge is small (+0.007 over v2 on the practice window) and comes from
  two trades' entry/exit timing. It is a timing refinement of a proven
  rule, not a new source of alpha — the leaderboard top (1.4295) sits at
  the perfect-foresight cap and is not chaseable by any causal rule tried.

## Other modes (off by default, for tuning only)

`BTC_LEDGER_PARAMS` may carry a JSON object overriding any parameter; the
grading sandbox sets no such variable, so the defaults above apply.

- `mode: 'bounce'` — this strategy: dip below the mean plus an up-tick
  confirmation. Knobs: `bounceDip`, `bounceMinUp`, `bounceV`.
- `mode: 'mr'` — plain mean reversion: the v2 rule, dip below the mean with
  no confirmation. Knobs: `mrDip`, `mrExit`, `mrStopPct`, `mrMaxHold`,
  `mrBuyPct`, `mrMinHold`, `mrCooldown`.
- `mode: 'ema'` — the original trend follower: EMA 8/32 with entry/exit
  bands, `entryMode: 'cross'` or `'level'`, `scaleIn`, `rotateMargin`,
  `confirmSteps`.
- `mode: 'rot'` — momentum rotation: hold the single strongest asset by
  K-step return (`momWindow`, `enterScore`, `exitScore`, `topMargin`,
  `strongScore`), or BTC when none clears the entry score.
- Shared mean-reversion knobs: `mrMeanWindow`, `mrTrendWindow` (0 disables
  the trend filter).
