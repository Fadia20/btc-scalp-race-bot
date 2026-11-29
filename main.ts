// BTC scalp race bot: a two-engine, long-only trader for 1-minute cbBTC bars.
//
// Engine 1 (core): buy a short dip inside a rising trend, ride the recovery.
//   Entry: the trailing 60-bar return is above +0.10% (an uptrend) and the
//   last 2 bars fell more than 0.15% (a dip). Stake 42% of equity.
//   Exit: +0.70% over cost (take profit), -0.40% (stop), or 90 bars held.
//
// Engine 2 (pace): the race ranks only bots with at least 20 filled orders
//   in the window, so early in a run this engine keeps the trade count on a
//   pace that reaches 20 trades within the first 240 bars, then switches
//   off for good. Its round trips are deliberately small (about $105: just
//   over the $100 minimum buy), because fees are proportional and price
//   impact grows with size, so a small trip costs only a few cents while a
//   full-size one pays for impact it does not need. A pace trip buys only
//   when the last bars are not rising (never chasing a spike) and exits
//   after 5 bars, at +0.25%, or at -0.30%.
//
// Everything is decided from the bars the harness sends: no clock, no
// network, no files, no randomness, so two runs on the same bars answer
// byte for byte the same. Prices are kept as floats over raw integer
// closes; + - * / on float64 are correctly rounded, so this is stable.

import { runBars, type BarsState, type BuyInput, type SellInput } from './vendor/makefun-bars.ts';

const SYMBOL = 'CBBTC';
const MAX_SLIPPAGE_BPS = 150;

// Core engine parameters.
const TREND_BARS = 60;
const TREND_MIN = 0.001; // trailing 60-bar return must exceed +0.10%
const DIP_BARS = 2;
const DIP_MIN = 0.0015; // last 3 bars must fall more than 0.15%
const CORE_SIZE = 0.42; // share of equity staked on a core entry
const CORE_TAKE = 0.007;
const CORE_STOP = 0.004;
const CORE_MAX_HOLD = 90;

// Pace engine parameters.
const PACE_TARGET_TRADES = 20;
const PACE_WINDOW_BARS = 240;
const PACE_BARS_PER_TRADE = 6; // emergency pace: start a trip when the bars left fit this per trade owed
const PACE_SIZE_QUOTE = 105_000_000n; // 105 USDC in quote units
const PACE_TAKE = 0.0025;
const PACE_STOP = 0.003;
const PACE_MAX_HOLD = 5;

const closes: number[] = [];
let filledOrders = 0;
let entrySeq = -1;
let entryKind: 'core' | 'pace' | null = null;
let pendingKind: 'core' | 'pace' = 'core'; // kind of the buy most recently sent
let sentBuy = false; // a buy order is in flight (fills on the next batch)

function ret(h: number): number {
  if (closes.length <= h) return 0;
  return closes[closes.length - 1]! / closes[closes.length - 1 - h]! - 1;
}

/** The position's gain over its cost at the latest close, or null when flat. */
function gainOverCost(state: BarsState): number | null {
  const held = state.positions.get(SYMBOL);
  if (held === undefined || held.qty === 0n) return null;
  const value = state.value(SYMBOL, held.qty);
  if (held.cost === 0n) return null;
  return Number(value) / Number(held.cost) - 1;
}

await runBars({
  onBatch(state, batch) {
    for (const f of batch.fills) if (f.status === 'filled') filledOrders++;
    for (const bar of batch.bars) if (bar.symbol === SYMBOL) closes.push(Number(bar.c));
    if (state.warmingUp) return [];
    if (closes.length === 0) return [];

    const held = state.positions.get(SYMBOL);
    const holding = held !== undefined && held.qty > 0n;
    if (!holding) {
      entryKind = null;
      entrySeq = -1;
    } else if (entryKind === null) {
      // First batch that shows the position: the buy filled on this bar.
      entrySeq = state.seq;
      entryKind = pendingKind;
    }
    sentBuy = false;

    const orders: (BuyInput | SellInput)[] = [];

    if (holding) {
      const gain = gainOverCost(state);
      const heldBars = entrySeq >= 0 ? state.seq - entrySeq : 0;
      if (gain !== null) {
        const kind = entryKind ?? 'core';
        const take = kind === 'pace' ? PACE_TAKE : CORE_TAKE;
        const stop = kind === 'pace' ? PACE_STOP : CORE_STOP;
        const maxHold = kind === 'pace' ? PACE_MAX_HOLD : CORE_MAX_HOLD;
        if (gain >= take || gain <= -stop || heldBars >= maxHold) {
          orders.push({ side: 'sell', symbol: SYMBOL, qty: held.qty, max_slippage_bps: MAX_SLIPPAGE_BPS });
        }
      }
      return orders;
    }

    // Flat: look for a core entry first.
    if (closes.length > TREND_BARS && ret(TREND_BARS) > TREND_MIN && ret(DIP_BARS) < -DIP_MIN) {
      const stake = (state.equity * BigInt(Math.round(CORE_SIZE * 10_000))) / 10_000n;
      const size = stake < state.cash ? stake : state.cash;
      if (size >= BigInt(state.hello.fees.min_notional_quote_units)) {
        orders.push({ side: 'buy', symbol: SYMBOL, notional_quote_units: size, max_slippage_bps: MAX_SLIPPAGE_BPS });
        sentBuy = true;
        pendingKind = 'core';
        return orders;
      }
    }

    // Pace engine: only while the run is young enough that the 240-bar
    // activity window is still open, and only when the trades still owed
    // no longer fit comfortably in the bars left.
    if (state.seq < PACE_WINDOW_BARS && filledOrders < PACE_TARGET_TRADES) {
      const owed = PACE_TARGET_TRADES - filledOrders;
      const barsLeft = PACE_WINDOW_BARS - state.seq;
      const emergency = barsLeft <= owed * PACE_BARS_PER_TRADE;
      if (emergency && ret(DIP_BARS) <= 0 && state.cash >= PACE_SIZE_QUOTE) {
        orders.push({ side: 'buy', symbol: SYMBOL, notional_quote_units: PACE_SIZE_QUOTE, max_slippage_bps: MAX_SLIPPAGE_BPS });
        sentBuy = true;
        pendingKind = 'pace';
        return orders;
      }
    }

    return orders;
  },
});
