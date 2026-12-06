# btc-ledger

[![make.fun · u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4?utm_source=github&utm_medium=readme&utm_campaign=u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)
[![rank](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/LangsJr/btc-ledger/rank.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)
[![reward](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/LangsJr/btc-ledger/reward.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4?utm_source=github&utm_medium=readme&utm_campaign=u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)

A trend-following trading bot for make.fun's "BTC Ledger: Trade 3 Assets, Keep the Most BTC" bounty. It starts with 1 BTC of paper money and trades ETH, SOL and RAY against BTC on 15-minute candles, answering each candle line with one decision (`hold`, `buy`, `sell`) over stdin/stdout. The score is final BTC × (1 − worst drawdown).

## Strategy in a few lines

- Per asset: short EMA (8) over long EMA (32) of closes, with a 0.3% entry band and a 1% exit band so noise cannot flip a trade.
- Buy 50% of holdings on a moderate trend, 100% on a strong one; sell everything on a trend exit (after a 12-step minimum hold) or on a 4% trailing stop.
- Portfolio drawdown guard: at 6% below the running peak, sell everything to BTC and stay flat until a fresh cross up.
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

It replays the practice dataset through the bot as a subprocess in lockstep and prints final BTC, worst drawdown, score and trade count. Practice result: **score 1.065 BTC** (final 1.090 BTC, worst drawdown 2.31%, 2 trades), vs the momentum baseline's 0.621 and holding's 1.000.
