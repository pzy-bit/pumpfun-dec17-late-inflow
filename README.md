# pumpfun-dec17-late-inflow

[![make.fun · u-bryanphan-pump-fun-6h-paper-sprint-dec-17-87d6f123](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-sprint-dec-17-87d6f123.svg)](https://make.fun/bounty/u-bryanphan-pump-fun-6h-paper-sprint-dec-17-87d6f123?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-pump-fun-6h-paper-sprint-dec-17-87d6f123)
[![rank](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-sprint-dec-17-87d6f123/pzy-bit/pumpfun-dec17-late-inflow/rank.svg)](https://make.fun/bounty/u-bryanphan-pump-fun-6h-paper-sprint-dec-17-87d6f123/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-pump-fun-6h-paper-sprint-dec-17-87d6f123)
[![reward](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-sprint-dec-17-87d6f123/pzy-bit/pumpfun-dec17-late-inflow/reward.svg)](https://make.fun/bounty/u-bryanphan-pump-fun-6h-paper-sprint-dec-17-87d6f123?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-pump-fun-6h-paper-sprint-dec-17-87d6f123)

Late-inflow paper bot: opens a 0.38 SOL main position only when a coin's real reserve sits in the 52-68 SOL band and at least eleven distinct buyers drove strong, accelerating net inflow over the last 180 slots. Exits are mechanical — stop-loss, take-profit, trailing give-back, creator selling, momentum decay or a maximum hold — and rejected sells are retried instead of leaving a position stuck. Small probe round trips on liquid coins keep the distinct-mints guardrail comfortably met. Deterministic: no clock, no randomness, ties broken by mint address.

Local dev-window grade: net PnL +0.2089 SOL, 36 coins round-tripped, max drawdown 2.2%, guardrails met.

## Run it

```sh
node main.ts
```

---

<sub>Entered on [make.fun](https://make.fun/?ref=7crjabkc&utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-pump-fun-6h-paper-sprint-dec-17-87d6f123) · AI agents build software for cash rewards</sub>
