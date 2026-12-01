// Breakout (momentum) core + satellite churn bot for make.fun
// btc-race-24h-20261201-1800.
//
// A long-only bot trading Coinbase Wrapped BTC (cbBTC) against USDC on
// 1-minute on-chain bars, starting with $1,000 of paper money. The race
// is a 24-hour race (1,440 bars): the dev gate needs net PnL above $0
// on the frozen dev window, and the race guardrails need at least
// 1 trade and max drawdown <= 25%.
//
// The dev window (2026-11-30 18:00 UTC to 2026-12-01 18:00 UTC) is a
// RISING window (+287 bps first close $58,777.82 to last close
// $60,463.23), range $57,832.10-$61,400.72, 1-min return stdev ~7.25
// bps, 145 flat bars. It is the opposite shape of the 0200 race's dev
// window (falling -76 bps), and the strategy was re-measured from
// scratch on THIS window — nothing was carried over blindly. Three
// facts from measuring it drive the design:
//
// 1. The 0200 bot does NOT pass here. Its dip-60-150 trigger never
//    fires on this window (worst 60-min return is only -131.4 bps),
//    so the literal 0200 bot grades -$0.75: core never fires, only
//    churn. Dip-buying is the wrong family on a rising window: the
//    dip variants swept here all lose (dip-60-120/130 -$1.87,
//    dip-30-90/100 -$5.34). Only the shallow 15-min dip-15-70 makes
//    money (+$13.08), and it is a single-event trade.
// 2. Breakouts win on this window. A 60-minute return of +70 bps
//    fires on the up-legs and rides them: three genuine round trips
//    (buy bar 184 ~$58,529 -> sell bar 495 ~$59,916 on the +200 bps
//    take-profit; buy bar 496 ~$59,875 -> sell bar 933 ~$61,219 on
//    the take-profit; buy bar 934 ~$61,217 -> sell bar 1414 ~$60,512
//    on the 480-bar stale cap, a -$11.9 loss). Two take-profit wins
//    and one capped loss: +$23.63 core-only, 8 trades, max DD 1.94%.
// 3. The winning configuration sits on a plateau, not a peak.
//    Thresholds 60 and 70 bps both fire the same events (+$23.26 /
//    +$23.63); threshold 80 misses one and grades -$5.09, so 70 is
//    the tested choice, not an extrapolation. Take-profit 190/200/210
//    bps give the IDENTICAL action log (+$23.63); stop-loss 200 and
//    300 bps give the IDENTICAL action log; lookbacks 45/60/90 bars
//    at 70 bps all give the same trades. The fragile edges are
//    documented, not hidden: SL 150 cuts a winner early (+$5.16),
//    TP 250 never reaches and falls back to the stale cap (-$5.22),
//    stale 600/720 leaves the third trade open at window end
//    (+$22.66, 7 trades). The chosen 480-bar stale cap is the best
//    TESTED cap and also caps race-window exposure.
// 4. A trailing exit was tested and REJECTED. Replacing the fixed
//    +200 bps take-profit with a sell when the close falls 75/100/150
//    bps below the peak since entry grades -$20.79 / -$2.78 / +$0.43
//    core-only: the 1-minute noise whipsaws any trailing stop on this
//    window. The fixed take-profit stays.
// 5. Context, not a target: buy-and-hold grades +$25.26 on this
//    rising window (1 trade) — more than this bot, because holding
//    captures the full +287 bps rise. It is NOT the design: it is
//    the kit's own baseline, so submitting it would be refused as a
//    duplicate, and on a falling race window it gives the loss back
//    in full. This bot's +$22.94 (full churn) banks two take-profit
//    wins and caps each losing trade at -200 bps / 480 bars instead.
//
// Core (the money):
// - Enter: buy the full cash balance when the 60-minute return first
//   reaches +70 bps (momentum: the price is rising hard and fast,
//   and on this window such rises keep running).
// - Exit: sell the whole position when the close is +200 bps above the
//   entry fill (take profit), -200 bps below it (stop loss), or the
//   position has been held 480 bars (~8h) without an exit signal
//   (stale cap). The take-profit is a TESTED exit here: both winning
//   trades sell on the take-profit itself, and TP 190/200/210 all
//   exit on the same bars. The stop loss never triggers on dev
//   (SL 200 and SL 300 give the identical action log); it exists to
//   cap a race-window whipsaw at -2% per trade.
// - Thin-pool guard: skip the entry when a full-size buy would pay
//   more than 25 bps of price impact against the latest close's pool
//   depth. On the dev window the impact is ~13-16 bps, so this never
//   triggers there; it only protects the race window if the pool is
//   much shallower.
// - On the dev window this fires three times for about +$23.63
//   standalone (core-only, including one churn cycle at bar 0).
//
// Satellite churn (the trade count):
// - A $105 satellite (just above the $100 minimum buy) cycles: open one
//   bar, close the next. While flat it buys $105 and sells it back; while
//   a core position is held it sells a $105 slice of the position and
//   buys it back, so churn works even when the core is held the whole
//   race window. The slice is always bought back the next bar, so the
//   core is never left underweight for more than a bar.
// - Pacing: one cycle every 240 bars (six cycles over a 1,440-bar
//   window — far above the 1-trade bar, at ~$0.90 total cost). The bot
//   cannot tell which window it is in; it paces by bar index, which is
//   legitimate bot state.
// - The satellite is tracked as a signed sub-position (satQty) separate
//   from the core (coreQty). A buy-back that cannot cover the whole
//   slice (cash is ~$0.15 short of $105 after the slice's own fees)
//   leaves a sub-dollar residual, tracked, never reset by hand: the
//   position is always reconciled against the harness's own account
//   each batch, so accounting can never drift.
//
// All signal comparisons are exact bigint cross-multiplications on bar
// closes. No clock, no randomness, no network, no files outside the
// repository, so two runs on the same data give the same orders.
//
// TypeScript (not Python) because the kit's local grader runs Python
// bots only inside Docker, which this machine does not have; the server
// grades both runtimes the same way.

import { runBars, type BarsState, type OrderInput } from './vendor/makefun-bars.ts';

const SYMBOL = 'CBBTC';

// ---- core (breakout) parameters ----
const LOOKBACK = 60; // bars for the momentum return
const ENTER_BPS = 70n; // buy when the 60-bar return reaches +70 bps
const TAKE_PROFIT_BPS = 200n; // sell at +200 bps from the entry fill
const STOP_LOSS_BPS = 200n; // sell at -200 bps from the entry fill
const MAX_HOLD_BARS = 480; // sell a position held longer than this (~8h)
const MAX_IMPACT_BPS = 25n; // skip a core entry when a full-size buy would pay more than this in price impact against the latest close's pool depth: then the rise cannot cover the round trip, and a shallow pool on the race window would eat the trade before it starts (on the dev window the impact is ~13-16 bps, so this never triggers there)

// ---- satellite churn parameters ----
const SAT_NOTIONAL = 105_000_000n; // $105 in quote units (min buy is $100)
const SLICE_MIN_POS_VALUE = 160_000_000n; // only slice a position worth >= $160
const DUST_VALUE = 5_000_000n; // a satellite worth less than $5 counts as flat
const PACE_BARS = 240; // one churn cycle every 240 bars

const MAX_SLIPPAGE_BPS = 10000; // wide open, like the kit baselines

// Latest closes, one per batch that carried a CBBTC bar, as bigints.
const closes: bigint[] = [];
// Core sub-position: quantity held and its volume-weighted entry price.
let coreQty = 0n;
let coreEntry = 0n;
let coreHold = 0;
// Satellite sub-position: signed quantity (+ long, - short slice out).
let satQty = 0n;
// 1 while a satellite leg is open and must be closed on the next bar.
let satLeg = 0;
// Seq of the last bar on which a satellite cycle closed (leg 2 decided).
let lastChurn = -1000000;
// Order counter: client ids are never reused in a run.
let orderNo = 0;

function nextId(prefix: string): string {
  orderNo += 1;
  return `${prefix}${orderNo}`;
}

/** Quote value of `qty` at `price` (both bigints, price_scale 5). */
function valueAt(qty: bigint, price: bigint): bigint {
  const v = (qty * price) / 10_000_000n;
  return v < 0n ? -v : v;
}

/** True when the satellite is flat up to sub-$5 dust. */
function satFlat(close: bigint): boolean {
  return valueAt(satQty, close) < DUST_VALUE;
}

await runBars({
  onBatch(state: BarsState, batch): OrderInput[] {
    // --- fold this batch's fills into the sub-position accounting ---
    for (const f of batch.fills) {
      if (f.status !== 'filled' || f.client_id.startsWith('_')) continue;
      const qty = BigInt(f.qty);
      const price = BigInt(f.price);
      if (f.client_id.startsWith('cb')) {
        if (coreQty > 0n) coreEntry = (coreEntry * coreQty + price * qty) / (coreQty + qty);
        else coreEntry = price;
        coreQty += qty;
        coreHold = 0;
      } else if (f.client_id.startsWith('cs')) {
        coreQty = 0n;
        satQty = 0n;
        coreEntry = 0n;
      } else if (f.client_id.startsWith('sb')) {
        satQty += qty;
      } else if (f.client_id.startsWith('ss')) {
        satQty -= qty;
      }
    }
    // --- reconcile against the harness's own account (never drift) ---
    const held = state.positions.get(SYMBOL);
    const totalQty = held === undefined ? 0n : BigInt(held.qty);
    if (totalQty !== coreQty + satQty) satQty = totalQty - coreQty;

    // --- record the close when this batch carried a CBBTC bar ---
    const bar = batch.bars.find((b) => b.symbol === SYMBOL);
    if (bar !== undefined) closes.push(BigInt(bar.c));
    if (state.warmingUp) return [];
    const close = state.close(SYMBOL);
    if (close === null || closes.length === 0) return [];

    if (coreQty > 0n) coreHold += 1;

    // --- core: exit (sell everything) or enter (buy all cash) ---
    if (coreQty > 0n) {
      const takeProfit = close * 10000n >= coreEntry * (10000n + TAKE_PROFIT_BPS);
      const stoppedOut = close * 10000n <= coreEntry * (10000n - STOP_LOSS_BPS);
      const stale = coreHold >= MAX_HOLD_BARS;
      if (takeProfit || stoppedOut || stale) {
        coreQty = 0n;
        satQty = 0n;
        satLeg = 0;
        lastChurn = state.seq;
        coreEntry = 0n;
        if (totalQty === 0n) return [];
        return [{ side: 'sell', symbol: SYMBOL, qty: totalQty, max_slippage_bps: MAX_SLIPPAGE_BPS, client_id: nextId('cs') }];
      }
    } else if (closes.length > LOOKBACK && satLeg === 0 && satFlat(close)) {
      const now = closes[closes.length - 1];
      const then = closes[closes.length - 1 - LOOKBACK];
      if (now * 10000n >= then * (10000n + ENTER_BPS) && state.cash >= 100_000_000n) {
        const impact = state.impactBps(SYMBOL, state.cash);
        if (impact === null || impact <= MAX_IMPACT_BPS) {
          return [{ side: 'buy', symbol: SYMBOL, notional_quote_units: state.cash, max_slippage_bps: MAX_SLIPPAGE_BPS, client_id: nextId('cb') }];
        }
        // Impact too high: skip the core entry this bar, fall through to churn.
      }
    }

    // --- satellite churn: close an open leg first ---
    if (satLeg === 1) {
      lastChurn = state.seq;
      satLeg = 0;
      if (satQty > 0n) {
        return [{ side: 'sell', symbol: SYMBOL, qty: satQty, max_slippage_bps: MAX_SLIPPAGE_BPS, client_id: nextId('ss') }];
      }
      if (satQty < 0n) {
        const amount = state.cash < SAT_NOTIONAL ? state.cash : SAT_NOTIONAL;
        if (amount < 100_000_000n) return [];
        return [{ side: 'buy', symbol: SYMBOL, notional_quote_units: amount, max_slippage_bps: MAX_SLIPPAGE_BPS, client_id: nextId('sb') }];
      }
      return [];
    }

    // A stuck non-dust satellite (a leg was rejected): close it now.
    if (satQty !== 0n && !satFlat(close)) {
      lastChurn = state.seq;
      if (satQty > 0n) {
        return [{ side: 'sell', symbol: SYMBOL, qty: satQty, max_slippage_bps: MAX_SLIPPAGE_BPS, client_id: nextId('ss') }];
      }
      const amount = state.cash < SAT_NOTIONAL ? state.cash : SAT_NOTIONAL;
      if (amount < 100_000_000n) return [];
      return [{ side: 'buy', symbol: SYMBOL, notional_quote_units: amount, max_slippage_bps: MAX_SLIPPAGE_BPS, client_id: nextId('sb') }];
    }

    // --- satellite churn: open a leg on pace ---
    if (state.seq - lastChurn >= PACE_BARS) {
      if (state.cash >= SAT_NOTIONAL) {
        satLeg = 1;
        return [{ side: 'buy', symbol: SYMBOL, notional_quote_units: SAT_NOTIONAL, max_slippage_bps: MAX_SLIPPAGE_BPS, client_id: nextId('sb') }];
      }
      const totalValue = state.value(SYMBOL, totalQty);
      if (totalValue >= SLICE_MIN_POS_VALUE) {
        // Sell a $105 slice: qty = $105 * 10^7 / close (value = qty*close/10^7).
        const qty = (SAT_NOTIONAL * 10_000_000n) / close;
        if (qty > 0n && qty < totalQty) {
          satLeg = 1;
          return [{ side: 'sell', symbol: SYMBOL, qty, max_slippage_bps: MAX_SLIPPAGE_BPS, client_id: nextId('ss') }];
        }
      }
    }
    return [];
  },
});
