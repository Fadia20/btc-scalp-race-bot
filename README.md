[![make.fun · btc-race-4h-20261129-1500](https://make.fun/badge/btc-race-4h-20261129-1500.svg)](https://make.fun/bounty/btc-race-4h-20261129-1500?utm_source=github&utm_medium=readme&utm_campaign=btc-race-4h-20261129-1500)
[![rank](https://make.fun/badge/btc-race-4h-20261129-1500/Fadia20/btc-scalp-race-bot/rank.svg)](https://make.fun/bounty/btc-race-4h-20261129-1500/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=btc-race-4h-20261129-1500)
[![reward](https://make.fun/badge/btc-race-4h-20261129-1500/Fadia20/btc-scalp-race-bot/reward.svg)](https://make.fun/bounty/btc-race-4h-20261129-1500?utm_source=github&utm_medium=readme&utm_campaign=btc-race-4h-20261129-1500)

# btc-scalp-race-bot

A long-only trading bot for the make.fun **BTC scalp race on 1-minute bars**:
it trades Coinbase Wrapped BTC (cbBTC) against USDC, minute by minute, in a
replay of on-chain prices. Paper money only — the bot starts with 1,000 USDC
and nothing is traded for real.

The bot speaks the `agent-fun/bars-replay/v1` protocol (newline-delimited
JSON on stdin/stdout) through the kit's SDK shim in `vendor/makefun-bars.ts`,
and runs as `node main.ts` on Node 22 with no install step.

## Strategy

Two engines share one position:

1. **Core — buy the dip in an uptrend.** When the trailing 60-bar return is
   above +0.10% and the last 2 bars fell more than 0.15%, it stakes 42% of
   equity. It exits at +0.70% over cost, at −0.40%, or after 90 bars.
   Frequent small trades bleed fees at this cost structure (a full-size
   round trip pays ~26 bps), so the core trades rarely and only on a
   genuine dip inside a genuine trend.
2. **Pace — guarantee the activity bar, cheaply.** The race ranks only
   bots with at least 20 filled orders in the window. Early in a run, if
   the trades still owed no longer fit comfortably in the first 240 bars,
   this engine makes small round trips of about $105 (just over the $100
   minimum buy): price impact grows with size, so a small trip costs a few
   cents. It never chases a rising bar, exits after 5 bars / +0.25% /
   −0.30%, and switches off for good once 20 trades are filled.

The bot reads no clock, no network and no files, and uses no randomness:
two executions on the same bars produce the same orders byte for byte.

## Layout

- `main.ts` — the bot (entrypoint, repository root)
- `vendor/makefun-bars.ts` — the kit's protocol SDK shim, byte-identical
- `LICENSE` — MIT
