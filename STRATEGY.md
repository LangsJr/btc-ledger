# Strategy: trend following with a trailing stop and a drawdown guard

The score is `final BTC × (1 − worst drawdown)`, so this bot is built to ride
real trends and to give back as little as possible when one turns. It trades
ETH, SOL and RAY against BTC on 15-minute candles, starting from 1 BTC.

## How it decides

Per asset it keeps a short EMA (8 steps) and a long EMA (32 steps) of closes,
plus the highest close of the last 24 steps.

- **Buy.** When the short EMA moves above the long EMA by more than the entry
  band (0.3%) the asset is armed, and while armed and trending up the bot
  buys: 50% of total holdings on a moderate trend, 100% on a strong one
  (short EMA more than 2% above the long EMA). A buy is capped at 95% of the
  cash actually free, so the replay can never reject it for insufficient BTC.
- **Sell (trend exit).** When the short EMA falls below the long EMA by more
  than the exit band (1%) — and the position has been held at least 12 steps,
  so one-step noise cannot flip it — the bot sells the whole position.
- **Sell (trailing stop).** When the close drops 4% below its 24-step peak,
  the bot sells the whole position immediately.
- **Drawdown guard.** When total holdings fall 6% below their running peak,
  the bot sells every position to BTC and stays flat until a fresh cross up
  clears the guard.
- **Never on the last step.** An order decided on the last step does not fill,
  so the bot holds there. Every line is answered, even when the answer is hold.

After a sell the asset needs a fresh cross up to re-arm, so a whipsaw cannot
buy it straight back.

## Bookkeeping

The bot tracks its own positions exactly with integer math (`BigInt`): it
knows its orders and the next open, so it can compute positions, the BTC
balance and total holdings the same way the replay does. A pending order is
applied when its asset's next line arrives (using that line's open); an order
whose asset shows no candle at the next step is dropped as rejected. All
prices are compared as integers; the EMAs use plain floating-point math, which
is deterministic, so two runs give identical decisions on every line.

## Why these parameters

Tuned on the practice window (288 steps, 2026-12-01–2026-12-04) with a local
backtester that replays the house engine exactly:

- A 1% entry band waits until step ~231 and misses the move — the practice
  trends separate the EMAs by well under 1% — so the entry band is 0.3% and
  the exit band is 1% (asymmetric: enter early, exit only on a real reversal).
- A 12-step minimum hold plus the exit band cut the whipsaw: the first
  version (EMA 6/24, no band) made 54 trades and scored 0.813; the tuned
  version makes 2 trades.
- A 48-step momentum filter for entries was tried and rejected: it delayed
  entry, so the bot bought higher and its drawdown grew.
- Practice result: **score 1.065 BTC** (final 1.090 BTC, worst drawdown
  2.31%, 2 trades) vs the momentum baseline's 0.621 and holding's 1.000.
  The first half of the practice window is flat (alts +0.1%/−0.9%/+0.4% vs
  BTC) and the bot scores 0.982 there; the second half trends and it scores
  1.039. That is the trade a trend follower makes: it gives back a little in
  a flat market and wins in a trending one.

## Retune (December 2026): why the bot still trades this way

After the server dev grade came back at 1.065 BTC (rank 516 of 4,162 — far
outside the 3 paid places), the bot was retuned against the same practice
window, with every candidate judged on the full window AND on each half
(steps 0–143 flat, 144–287 rally), and accepted only if it beat 1.065 on
all three and sat on a plateau. About 115 configurations were tried; none
beat the submitted bot. The evidence:

- The 15-minute BTC-ratio returns are mean-reverting (lag-1 autocorrelation
  −0.13 to −0.16) and each trade costs 0.3%, so reacting faster loses:
  level re-entry after a stop-out (16 trades) scored 0.999, a momentum
  rotation bot (60 trades) 0.834, a tight 2% guard with fast re-entry (63
  trades) 0.863. The house momentum baseline (440 trades) scores 0.621.
- The worst drawdown (2.31%) sits at step 222, a mid-rally pullback — not in
  the flat half — so delaying entry (confirmation streaks) or tightening the
  stop does not cut it; both scored worse (1.044–1.054).
- A perfect-foresight replay of the window caps at 1.447, so the leaderboard
  top (~1.43) is near the future-knowing optimum and not a target a causal
  bot can chase; chasing it would be fitting this window's noise.
- The submitted bot is therefore kept as-is: buy early on a confirmed EMA
  trend, hold the rally, exit only on a real reversal or a 4% trailing stop.

## Other modes (off by default, for tuning only)

`BTC_LEDGER_PARAMS` may carry a JSON object overriding any parameter; the
grading sandbox sets no such variable, so the defaults above apply.

- `entryMode: 'level'` — buy whenever the fast EMA sits above the slow one
  by the entry band, instead of only on a fresh cross, so the bot can
  re-enter a rally it was stopped out of. `cooldownSteps` (default 3) paces
  the re-buy after any sell, in both entry modes.
- `mode: 'rot'` — momentum rotation: hold the single strongest asset by
  K-step return (`momWindow`, `enterScore`, `exitScore`, `topMargin`,
  `strongScore`), or BTC when none clears the entry score.
- `confirmSteps` — buy only after the fast EMA has sat above the slow one
  for this many consecutive lines.
- `scaleIn` — top a partial position up toward `maxAssetPct` when the trend
  strengthens past `strongTrend`.
- `rotateMargin` — sell the weakest held asset into a much stronger one when
  free cash is too low to buy it.
