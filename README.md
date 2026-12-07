# btc-ledger

[![make.fun · u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4?utm_source=github&utm_medium=readme&utm_campaign=u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)
[![rank](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/LangsJr/btc-ledger/rank.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)
[![reward](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/LangsJr/btc-ledger/reward.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4?utm_source=github&utm_medium=readme&utm_campaign=u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)

A mean-reversion trading bot for make.fun's "BTC Ledger: Trade 3 Assets, Keep the Most BTC" bounty. It starts with 1 BTC of paper money and trades ETH, SOL and RAY against BTC on 15-minute candles, answering each candle line with one decision (`hold`, `buy`, `sell`) over stdin/stdout. The score is final BTC × (1 − worst drawdown).

## Strategy in a few lines

- Per asset: a 20-step simple moving average of closes. Buy 100% of holdings when the close falls 1.2% below the mean — the dip.
- Sell everything when the close recovers to 5% above the mean, drops 4% below its peak since entry (trailing stop), or after a 120-step maximum hold.
- Portfolio drawdown guard: at 6% below the running peak, sell everything to BTC and stay flat until a dip signal or a recovery to the mean.
- Exact integer bookkeeping (`BigInt`) of positions and balance; fully deterministic — two runs give identical decisions. See [STRATEGY.md](STRATEGY.md) for the full description and the practice results.

## Run it

```sh
# feed it candle lines (one JSON object per line, ETH/SOL/RAY per 15-min step)
cat candles.ndjson | node main.ts
```

Node 22+, standard library only, no network, no install.

## Backtest it

The backtester lives outside this repo (it is a dev tool, not part of the entry):

```sh
node ~/workspace/btc-ledger-work/backtest.mjs --bot "node main.ts"
```

It replays the practice dataset through the bot as a subprocess in lockstep and prints final BTC, worst drawdown, score and trade count. Practice result: **score 1.111 BTC** (final 1.146 BTC, worst drawdown 3.00%, 4 trades), vs the submitted trend follower's 1.065, the momentum baseline's 0.621, holding's 1.000 and an equal-thirds buy-and-hold's 1.054.
