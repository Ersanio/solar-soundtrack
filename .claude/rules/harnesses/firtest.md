---
paths:
  - 'scripts/firtest.ts'
---

# `firtest`: what it proves

The echo FIR maths, anchored on the two filters in the SNES manual that AddmusicK ships as
`EchoFilter0`/`EchoFilter1`, and on bsnes's own DSP behaviour. Also the echo-hazard diagnostics
built on it, and that a `$F1` above the first `#N` heads the starting channel's track and pairs with
the `$F5` under it, where one under another channel does not. `SST0528` is a `$F5` a later `$F1` loads
over, never heard where no note or rest stands between, the channel marker under a `$F5` above `#0`
included. `SST0529` is held to SMW's own filter, which sums to 135 and must stay quiet, and to
every preset, none of which may raise it; the runaway checks read `SST0500` and `SST0501` alone.
