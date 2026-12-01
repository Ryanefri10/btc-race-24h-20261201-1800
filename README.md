[![make.fun · btc-race-24h-20261201-1800](https://make.fun/badge/btc-race-24h-20261201-1800.svg)](https://make.fun/bounty/btc-race-24h-20261201-1800?utm_source=github&utm_medium=readme&utm_campaign=btc-race-24h-20261201-1800)
[![rank](https://make.fun/badge/btc-race-24h-20261201-1800/Ryanefri10/btc-race-24h-20261201-1800/rank.svg)](https://make.fun/bounty/btc-race-24h-20261201-1800/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=btc-race-24h-20261201-1800)
[![reward](https://make.fun/badge/btc-race-24h-20261201-1800/Ryanefri10/btc-race-24h-20261201-1800/reward.svg)](https://make.fun/bounty/btc-race-24h-20261201-1800?utm_source=github&utm_medium=readme&utm_campaign=btc-race-24h-20261201-1800)

# Breakout core + satellite churn cbBTC bot — make.fun btc-race-24h-20261201-1800

A long-only bot that trades Coinbase Wrapped BTC (cbBTC) against USDC on
1-minute on-chain bars, starting with $1,000 of paper money. Competition:
"Race a BTC trading bot live for 24 hours", $100 pot (1st $20, top 50
paid), entries open 2026-12-01 18:00 UTC (01:00 WIB 2 Dec), deadline
2026-12-02 18:00 UTC (01:00 WIB 3 Dec), race window 2026-12-02 18:15 UTC
to 2026-12-03 18:15 UTC. Entry FREE (entryFeeUsd null, entryFeesUsd
"0.00", verified live).

## Strategy

Two layers. The dev window (2026-11-30 18:00 UTC to 2026-12-01 18:00
UTC) is a RISING window (+287 bps start to finish, 1-minute return
stdev ~7.25 bps, 145 flat bars), range $57,832–$61,401. It is the
opposite shape of the 0200 race's dev window (falling −76 bps), so the
strategy was re-measured from scratch on THIS window — nothing was
carried over blindly.

- **Core breakout, full size:** enter when the 60-minute return first
  reaches +70 bps (buy all cash); exit (sell everything) at +200 bps
  above the entry fill, −200 bps below it, or after 480 bars held.
  Thin-pool guard: skip the entry when a full-size buy would pay
  >25 bps price impact. Standalone on dev: +$23.63 (3 round trips:
  buy bar 184 ~$58,529 → sell bar 495 ~$59,916 on the take-profit;
  buy bar 496 ~$59,875 → sell bar 933 ~$61,219 on the take-profit;
  buy bar 934 ~$61,217 → sell bar 1414 ~$60,512 on the 480-bar stale
  cap, a −$11.9 loss). Two take-profit wins and one capped loss.
- **Satellite churn, $105:** a $105 satellite cycles open one bar,
  close the next — buy $105 and sell it back while flat; sell a $105
  slice of the position and buy it back while a core position is held.
  One cycle every 240 bars (six cycles over a 1,440-bar window).
  Each round trip costs ~$0.15 in fees/slippage/impact, so the churn
  is a known, bounded ~$0.90 insurance premium for the ≥1-trade
  guardrail. Tracked as a signed sub-position, reconciled against the
  harness account every batch.
- All comparisons are exact bigint cross-multiplications on bar closes;
  no clock, no randomness, no network, no files outside the repo.

Why not the 0200 dip-buy bot or a trailing exit: the literal 0200 bot
(dip-60-150) grades −$0.75 on this window — its trigger never fires
(worst 60-min return here is only −131.4 bps). Every dip variant swept
here loses (dip-60-120/130 −$1.87, dip-30-90/100 −$5.34) except the
shallow dip-15-70 (+$13.08, single event). A trailing exit (sell 75/100/
150 bps below the peak since entry) grades −$20.79 / −$2.78 / +$0.43 —
the 1-minute noise whipsaws any trailing stop. The fixed +200 bps
take-profit sits on a plateau: TP 190/200/210, SL 200/300 and lookbacks
45/60/90 all give the identical action log.

## Dev-window result (local grade, kit grader, process driver)

- Net PnL: **+$22.940544** after all fees (16 trades, win rate 0.50,
  maximum drawdown 1.94%, return +2.29%)
- Fees $2.874248; net PnL at 2x fees +$20.073791 — still positive
  with margin.
- 0 rejected orders. Both final grades byte-identical (same net PnL,
  action-log sha, result sha); each grade's internal L1 check reports
  reproduced.
- Context on the same window: buy-and-hold +$25.26 (1 trade — more than
  this bot, because holding captures the full +287 bps rise; it is the
  kit's own baseline, so it is not a submittable design, and on a
  falling race window it gives the loss back in full), hold-cash $0.00,
  literal 0200 bot (dip-60-150) −$0.75, best dip (dip-15-70) +$13.08,
  best other breakout (bo-30-90) +$16.81.
- Honest note: the dev profit rides three breakout events on a rising
  window; a flat or falling race window gives fewer entries and the
  stop-loss caps each losing trade at −200 bps. The churn guarantees
  the trade guardrail either way. Dev PnL does not predict live results.
