# Native measurement

The data-driven three-target entry is documented in [Measurement v2 operator entry](issue122-stage-d/operator.md). The v1 instructions below remain the six-event regression contract.

`measurement-v1` separates native target execution from independent grading. It has no call-count, aggregate-token, financial or total elapsed-time budget. Costs are optional rough arithmetic over already captured usage; missing cost data never blocks execution. Native model capacities remain native settings. Transport inactivity and native-progress stall detection handle faults.

Run from a non-deployment checkout using Node 22 and PostgreSQL 18. The Prok target uses an explicitly configured dedicated, mount-free Lima VM with pinned native Host/executor images. Configure existing private credential file references and `BENCHMARK_HERMES_ROOT`/`BENCHMARK_HERMES_PYTHON`; never put credentials in the configuration. `BENCHMARK_PROKBOT_CONFIG` selects the existing private VM configuration. Secretary uses an independent sandbox and database.

Create a JSON configuration with `schema: "measurement-v1"`, `model: "deepseek-v4.1-flash"`, `endpoint: "https://opencode.ai/inference/go/openai/v1/chat/completions"`, and the six-event `timeline` from `examples/secretary-questions-v2-live.json`. Do not copy that example's legacy quota fields. Freeze a clean checkout first:

```sh
npm run benchmark -- measure prepare --config /absolute/private/config.json
npm run benchmark -- measure run --run RUN_UUID
npm run benchmark -- measure grade --run RUN_UUID --controls /absolute/private/withheld-controls.json
npm run benchmark -- measure report --run RUN_UUID
npm run benchmark -- measure export --run RUN_UUID --out /absolute/private/export
```

The runner seals Prok before starting Secretary and does not print answers while the pair runs. Each arm uses its own fresh native data. After event four, it waits for native quiescence, performs the declared boundary and records its identity. Maintenance success is not a prerequisite for grading captured answers. Both arms remain in the denominator even if one fails.

`run` is single-use: a started run cannot replay an uncertain target delivery. A failed run retains its prefix and original error. `measure stop --run RUN_UUID` requests owned shutdown. An exported bundle can be reported or regraded with `--bundle PATH`, but cannot run or stop targets. Grading has a separate immutable grade ID; the first grade stays the default and explicit `--grade ID` selects a diagnostic round. Failed packet transport/structure has at most three attempts; valid low scores and wrong qualification labels are not retried for a better result. Qualification can be reused within the same paired batch on the same day and unchanged reader/model/prompt/rules/controls; returned identity drift invalidates the batch.

For regrading set `BENCHMARK_DISABLE_TARGET=1`. For offline reporting additionally set `BENCHMARK_DISABLE_JUDGE=1`. Report execution and grading coverage alongside atomic fact metrics. Incomplete coverage is not a complete accuracy score. Old operator runs retain their old contracts and must not be pooled with this native-default condition. C16 and architecture ranking remain separate.
