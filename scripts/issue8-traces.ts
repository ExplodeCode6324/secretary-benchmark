/** Replay hash-bound local observations. Never return prompts or identifiers. */
import { join } from "node:path";
import { isDeepStrictEqual as equal } from "node:util";
import {
  deploymentGuard,
  read,
  readJSON,
  repository,
  requireThat as check,
  sha,
} from "../test_case/online/benchmark/io.ts";
import { verifyFormal } from "../test_case/online/benchmark/measurement/formal/journal.ts";
import { verify } from "../test_case/online/benchmark/measurement/v3/runtime/store.ts";
import {
  estimate,
  outputCap,
} from "../test_case/online/benchmark/measurement/v3/runtime/script.ts";
import { requests } from "../test_case/online/benchmark/measurement/v3/lifecycle/requests.ts";
import { mapRoute } from "../test_case/online/benchmark/measurement/v3/grading/routes.ts";
import { pairProfile } from "../test_case/online/benchmark/measurement/v3/pair.ts";
type Data = Record<string, any>;
const bytes = (v: unknown) => Buffer.byteLength(JSON.stringify(v));
const coldPins = {
  cold: "8f79545bb1a5e425f84e430e1cf19d9cd92ba7215f285a512aa457541ae59cd8",
  "64000": "5e1c6813bca711da7eaad946bc20d0129f23ebfbdb081e5a875b246032fbe35d",
  "32768": "576142c2f3aa3fb02102a617b95d9b5d3b8284f0e75f964863ceb9667c16b3ab",
};
function pinned(file: string, pin: string) {
  const data = read(file);
  check(sha(data) === pin, "CAPACITY_PIN");
  return JSON.parse(data.toString());
}
// Same UTF-16 chunks as the fixture. Reuse identical chunks of long prefixes.
function counter() {
  const chunks = new Map<string, number>();
  return (body: unknown) => {
    const text = JSON.stringify(body);
    let n = 0;
    for (let i = 0; i < text.length; i += 1024) {
      const part = text.slice(i, i + 1024);
      if (!chunks.has(part)) chunks.set(part, estimate(part));
      n += chunks.get(part)!;
    }
    return n;
  };
}

// Solve w >= x + max(2048, ceil(w / 20)). Fixed request only, never
// extrapolate a rollout or compaction schedule at a different deployment.
export const coreFloor = (x: number) => Math.max(x + 2048, Math.ceil((x * 20) / 19));
export function capacity(
  core: boolean,
  role: string,
  input: number,
  prompt: number,
  cap: number | null,
  tools: number,
  world: number,
) {
  const profile = pairProfile(core ? "secretary" : "prokbot", 100000);
  const budget = profile.roles.find(
    (r) =>
      r.role === (role === "approval" ? "helper" : role === "verification" ? "extraction" : role),
  );
  check(
    budget &&
      [input, prompt, tools, world].every((n) => Number.isSafeInteger(n) && n >= 0) &&
      world <= budget.worldReserve &&
      world <= input &&
      tools === (core && ["main", "task"].includes(role) ? 4096 : 0),
    "CAPACITY_ROLE",
  );
  const initial = budget.generation?.requestOutputTokens ?? budget.outputTokens;
  check(
    (!core && cap === null) ||
      cap === initial ||
      (cap != null && cap === budget.generation?.retryRequestOutputTokens),
    "CAPACITY_CAP",
  );
  const output = cap ?? initial,
    safety = budget.safetyTokens,
    usable = 100000 - output - tools - safety;
  const peak = Math.max(input, prompt) + output + tools;
  return {
    role,
    input,
    prompt,
    cap,
    output,
    tools,
    world,
    safety,
    usable,
    need: peak + safety,
    remaining: usable - Math.max(input, prompt),
    floor: core ? coreFloor(peak) : peak,
    // Counterfactual only. A real retry can have a different prefix.
    lastTier: peak + safety + budget.outputTokens - output,
  };
}
function summary(rows: ReturnType<typeof row>[]) {
  check(rows.length && rows.every((r, i) => r.seq === i + 1), "CAPACITY_SEQUENCE");
  const max = (key: "need" | "input" | "prompt" | "floor" | "lastTier" | "wireBytes", xs = rows) =>
    xs.reduce((a, b) => (b[key] > a[key] ? b : a));
  const total = (key: "input" | "prompt" | "wireBytes") => rows.reduce((v, r) => v + r[key], 0);
  const roles = [...new Set(rows.map((r) => r.role))].map((role) => {
    const calls = rows.filter((r) => r.role === role);
    return {
      role,
      count: calls.length,
      peak: max("need", calls),
      prompt: max("prompt", calls).prompt,
      lastTier: max("lastTier", calls).lastTier,
    };
  });
  const sources = [...new Set(rows.map((r) => r.source))].map((source) => [
    source,
    rows.filter((r) => r.source === source).length,
  ]);
  return {
    rows,
    calls: rows.length,
    missing: rows.filter((r) => r.cap === null).length,
    roles,
    sources,
    cumulative: {
      prompt: total("prompt"),
      estimate: total("input"),
      wireBytes: total("wireBytes"),
    },
    maxInput: max("input"),
    maxPrompt: max("prompt"),
    peak: max("need"),
    maxBytes: max("wireBytes").wireBytes,
    lastTier: max("lastTier").lastTier,
    floor: max("floor").floor,
    restart: rows.filter((r) => r.phase === "restart").map((r) => [r.seq, r.need]),
  };
}
function row(
  seq: number,
  phase: string,
  wireBytes: number,
  prompt: number,
  cap: number | null,
  b: Data,
  core: boolean,
) {
  const c = core
    ? capacity(
        true,
        b.role,
        b.estimated_tokens,
        prompt,
        cap,
        b.tool_reserve_tokens,
        b.world_reserve_tokens,
      )
    : capacity(false, b.kind, b.input, prompt, cap, 0, 0);
  if (core) {
    check(
      b.count_method === "utf8_bytes_upper_estimate_v1" &&
        b.effective_context_window === 100000 &&
        b.catalog_context_window === 1000000 &&
        b.generation_policy.reasoning_token_limit === "unsupported" &&
        b.generation_policy.requested_reasoning === (b.role === "alignment" ? "off" : "low") &&
        b.generation_policy.adapter_reasoning === b.generation_policy.requested_reasoning &&
        b.safety_margin_tokens === c.safety &&
        b.effective_output_tokens === cap &&
        b.requested_output_tokens === cap &&
        b.usable_input_tokens === c.usable &&
        b.generation_policy.input_limit_tokens === 100000,
      "CAPACITY_CORE",
    );
  } else {
    check(
      b.cap === cap &&
        b.expected === c.output &&
        b.input === prompt &&
        b.total === c.need &&
        b.remaining === c.remaining &&
        b.capStatus === (cap === null ? "UNKNOWN" : "MATCH"),
      "CAPACITY_PROK",
    );
  }
  return { seq, phase, wireBytes, source: core ? String(b.count_source) : "scripted-cl100k", ...c };
}

// Recompute Core's final-wire count (budget.ts). Inclusive prompt tokens,
// World inside estimate, cap inclusive of reasoning, no cache deduction.
function replay(core: boolean, live = false) {
  const prior = new Map<string, { length: number; prompt: number; prefix: string }>();
  const count = counter();
  return (seq: number, w: Data, body: Data, b: Data, id?: string) => {
    const prompt = w.usage?.prompt_tokens,
      cap = outputCap(body);
    check(
      w.seq === seq &&
        w.complete &&
        w.http === 200 &&
        w.jsonSha256 === sha(JSON.stringify(body)) &&
        w.maxTokens === cap &&
        (live ? Number.isSafeInteger(prompt) : count(body) === prompt) &&
        w.jsonBytes === bytes(body),
      "CAPACITY_WIRE",
    );
    if (core) {
      check((body.tools?.length ? 4096 : 0) === b.tool_reserve_tokens, "CAPACITY_TOOLS");
      const ms = body.messages,
        base = prior.get(b.baseline_call_id);
      let expected = bytes(body) + 256;
      if (base) {
        check(sha(JSON.stringify(ms.slice(0, base.length))) === base.prefix, "CAPACITY_PREFIX");
        const tail = ms.slice(base.length);
        expected = base.prompt + (tail.length ? bytes(tail) + 256 + 32 * tail.length : 0);
      }
      check(
        (base
          ? ["observed_usage", "usage_derived_estimate"].includes(b.count_source)
          : b.count_source === "conservative_fallback") &&
          expected + b.world_reserve_tokens === b.estimated_tokens &&
          id &&
          !prior.has(id),
        "CAPACITY_ESTIMATE",
      );
      prior.set(id, { length: ms.length, prompt, prefix: sha(JSON.stringify(ms)) });
    }
    return row(seq, w.request.phase, w.jsonBytes, prompt, cap, b, core);
  };
}

export function adoption(events: Data[], rows: { seq: number; role: string; need: number }[]) {
  return events.map((e) => {
    const a = e.request,
      b = e.adopted;
    check(
      rows[a - 1]?.role === "summary" &&
        (b == null || (Number.isSafeInteger(b) && b > a && rows[b - 1]?.role === "main")),
      "CAPACITY_ADOPTION",
    );
    const until = rows.slice(a - 1, b == null ? undefined : b - 1);
    return {
      request: a,
      adopted: b,
      verified: !!e.valid && b != null,
      retained: e.retained.length,
      tail: e.windowTail,
      peakUntilAdopted: Math.max(...until.map((x) => x.need)),
      after: b ? rows[b - 1].need : null,
    };
  });
}
function rb(root: string, pin: Data, name: string) {
  const dir = join(root, "rb", name + "-bundle"),
    m = pinned(join(dir, "manifest.json"), pin.sha256),
    r = pinned(join(dir, "report.json"), pin.reportSha256),
    s = r.samples[0];
  const v = verify(join(dir, "sample-0"), pin.seal);
  check(
    m.report === pin.reportSha256 &&
      m.run === pin.run &&
      r.summary.run === pin.run &&
      s.receipt.freeze === pin.freeze &&
      v.frozen.freeze === pin.freeze &&
      v.frozen.plan.arm === pin.arm &&
      v.frozen.plan.transport === "scripted",
    "CAPACITY_RB",
  );
  const frames = v.checkpoints
    .filter((c) => c.dispatch === "COMPLETED")
    .map((c) => v.json(c.state) as any);
  const core = pin.arm === "secretary",
    run = replay(core),
    obs = s.observation;
  const rows = requests(v.frozen, frames).map(({ wire, call }, i) => {
    const budget = core ? call?.budget : obs.budget.rows[i];
    check(budget, "CAPACITY_BUDGET");
    const a = run(i + 1, wire, wire.body, budget, call?.id);
    const c = s.cache.calls[i];
    check(
      c.seq === a.seq &&
        c.prompt === a.prompt &&
        c.phase === a.phase &&
        c.role === wire.role &&
        (core ? c.estimate === a.input : budget.seq === a.seq && budget.sha256 === wire.jsonSha256),
      "CAPACITY_CACHE",
    );
    return a;
  });
  check(rows.length === pin.calls && rows.length === s.cache.calls.length, "CAPACITY_RB_ROWS");
  return {
    name,
    seal: pin.seal,
    arm: pin.arm,
    variant: s.plan.profile.prokbotVariant ?? null,
    pressure: core ? s.lifecycle.pressure : s.receipt.nativePressure,
    cycles: s.upkeep.distinct.length,
    exits: s.lifecycle.points.map((p: Data) => [p.first, p.rawExit]),
    ...summary(rows),
    ...(core
      ? {}
      : {
          adoption: adoption(obs.compression.rows, rows),
          synthesis: obs.synthesis.rows.map((x: Data) => [x.planned, x.observed, x.status]),
        }),
  };
}
function cold(root: string, name: string, digest: string, head: string) {
  const c = pinned(join(root, "rb", "s125-" + name + "-v2.json"), digest);
  check(
    !c.live &&
      c.head === head &&
      c.scenario === "cold" &&
      c.window === (name === "cold" ? 100000 : Number(name)),
    "CAPACITY_COLD",
  );
  if (c.window < 100000) {
    const m = /CAPACITY_BLOCKED: input=(\d+), usable=(\d+), output=(\d+)/.exec(c.interrupted);
    check(
      m &&
        c.status === "INCOMPLETE" &&
        +m[1] > +m[2] &&
        +m[2] === c.window - +m[3] - 4096 - Math.max(2048, Math.ceil(c.window / 20)),
      "CAPACITY_FAILURE",
    );
    return {
      window: c.window,
      stage: c.failure.stage,
      input: +m[1],
      usable: +m[2],
      deficit: +m[1] - +m[2],
    };
  }
  return {
    window: c.window,
    ...summary(
      c.metrics.map((x: Data, i: number) =>
        row(
          i + 1,
          String(x.phase),
          x.bytes,
          x.prompt,
          x.wireGeneration.output_tokens,
          x.budget,
          true,
        ),
      ),
    ),
  };
}
export function traces(root: string, resource: string) {
  deploymentGuard(repository, root);
  check(
    process.env.BENCHMARK_DISABLE_TARGET === "1" && process.env.BENCHMARK_DISABLE_JUDGE === "1",
    "CAPACITY_DISABLE",
  );
  const receipt = readJSON(join(repository, "docs/fix/evidence/issue8-formal/R-B.json"));
  const checks = Object.entries(coldPins).map(([name, pin]) => cold(root, name, pin, receipt.core));
  const names = ["s1", "p1", "s2", "p2", "p3", "s3", "p4", "p5"];
  check(names.length === receipt.observations.length, "CAPACITY_RB_COUNT");
  const reports = names.map((name, i) => rb(root, receipt.observations[i], name));
  const seals = readJSON<Record<string, string[]>>(join(root, "seals.json"));
  const h3runs = Object.entries(seals).map(([name, pin]) => h3(root, name, pin, resource));
  check(new Set(h3runs.map((r) => r.seal)).size === h3runs.length, "CAPACITY_SEAL_DUPLICATE");
  for (const branch of ["R08-A", "R08-B"]) {
    const s = h3runs.find((r) => r.name === "S-" + branch),
      p = h3runs.find((r) => r.name === "P-" + branch);
    if (s && p) check(s.inputs === p.inputs, "CAPACITY_INPUT_DRIFT");
  }
  return { checks, reports, h3runs };
}

function formalRows(v: ReturnType<typeof verifyFormal>, partial: boolean, live: boolean) {
  const { plan } = v.frozen.spec;
  const core = plan.arm === "secretary";
  const collect = (source: string) =>
    v.refs.flatMap((r) =>
      r.source === source && "value" in r.content ? [v.json(r.content.value) as Data] : [],
    );
  const receipts = collect("capture.receipt").sort((a, b) => a.seq - b.seq);
  const calls = collect(plan.arm + ".call"),
    policies = collect("prokbot.policy");
  const life = collect(core ? "secretary.lifecycle" : "prokbot.pressure")[0];
  check(
    calls.length === receipts.length &&
      (partial || (life && (core ? life.calls.length : policies.length) === receipts.length)),
    "CAPACITY_H3_ROWS",
  );
  const run = replay(core, live);
  const body = (w: Data) => v.json(w.request.content.value) as Data;
  const rows = receipts.map((w, i) => {
    const req = body(w);
    if (core) {
      const rec = calls[i],
        detail = life?.calls[i];
      check(
        rec.link.seq === w.seq &&
          rec.request.content.value.sha256 === w.request.content.value.sha256 &&
          (partial || (detail.call === rec.call.id && detail.seq === w.seq)),
        "CAPACITY_S_LINK",
      );
      if (live) {
        const u = rec.call.usage;
        check(
          u.status === "observed" &&
            u.validation === "provider_prompt_checked" &&
            u.prompt_tokens === w.usage.prompt_tokens &&
            u.cached_input_tokens + u.uncached_input_tokens === u.prompt_tokens &&
            u.cached_input_tokens === w.usage.prompt_tokens_details.cached_tokens &&
            u.output_tokens === w.usage.completion_tokens &&
            u.reasoning_tokens === w.usage.completion_tokens_details.reasoning_tokens &&
            u.reasoning_tokens <= u.output_tokens &&
            u.output_tokens <= w.maxTokens &&
            u.prompt_tokens + u.output_tokens === w.usage.total_tokens,
          "CAPACITY_USAGE",
        );
      }
      const r = run(i + 1, w, req, rec.call.budget, rec.call.id);
      if (!partial)
        check(
          r.usable - r.input === detail.remainingEstimate &&
            r.usable - r.prompt === detail.remainingPrompt &&
            detail.requestBytes === r.wireBytes &&
            detail.role === r.role,
          "CAPACITY_S_MARGIN",
        );
      return r;
    }
    const { request, policy } = policies[i],
      c = calls[i];
    check(
      policy.seq === w.seq &&
        c.seq === w.seq &&
        request.content.value.sha256 === w.request.content.value.sha256 &&
        c.liveBudget.cap === w.maxTokens &&
        c.inputRemaining === policy.budget.remaining,
      "CAPACITY_P_LINK",
    );
    return run(i + 1, w, req, policy.budget);
  });
  return { collect, life, receipts, rows, body };
}

function h3(root: string, name: string, pin: string[], resource: string) {
  const [dir, digest] = pin;
  const partial = name === "S-X01-A-prefix";
  check(
    /^[a-zA-Z0-9][a-zA-Z0-9_.-]+$/.test(dir) && /^[a-f0-9]{64}$/.test(digest),
    "CAPACITY_H3_PIN",
  );
  const v = verifyFormal(join(root, dir), digest),
    { plan, route } = v.frozen.spec;
  const core = plan.arm === "secretary",
    profile = pairProfile(plan.arm, 100000, plan.profile.prokbotVariant);
  check(
    v.seal.result === (partial ? "INCOMPLETE" : "COMPLETE") &&
      route.kind === "fixture" &&
      equal(profile, plan.profile) &&
      plan.run === dir &&
      name.startsWith(core ? "S-" : "P-") &&
      (core || plan.profile.prokbotVariant === "native-budget-v1"),
    "CAPACITY_H3_SCOPE",
  );
  const branch = name.split("-")[1] === "W3" ? "W3" : name.split("-").slice(1, 3).join("-");
  check(
    branch === "W3" ? plan.sample === "W-" + plan.arm : plan.sample.includes(branch),
    "CAPACITY_BRANCH",
  );
  const { collect, life, receipts, rows, body } = formalRows(v, partial, false);
  const deliveries = collect(plan.arm + ".delivery").map((x) => (core ? x.delivery : x.d));
  const routed = deliveries.map((d) => mapRoute(plan.arm, d).text);
  const common = {
    name,
    deliveries: deliveries.length,
    bytes: deliveries.reduce((n, d) => n + Buffer.byteLength(d.text), 0),
    routedBytes: routed.reduce((n, t) => n + Buffer.byteLength(t), 0),
    routedCl100k: routed.reduce((n, t) => n + estimate(t), 0),
    seal: digest,
    arm: plan.arm,
    variant: plan.profile.prokbotVariant ?? null,
    inputs: plan.hashes.inputs,
    pressure: life?.pressure ?? "INCOMPLETE",
    status: v.seal.result,
    ...summary(rows),
  };
  if (partial) {
    const cursor = JSON.parse(body(receipts[21]).messages.at(-1).content).next_cursor;
    check(rows.length === 34 && cursor && receipts[33].role === "main", "CAPACITY_X01_PREFIX");
    return {
      ...common,
      cursorVisible: [22, 32, 34].map((seq) => [
        seq,
        JSON.stringify(body(receipts[seq - 1])).includes(cursor),
      ]),
    };
  }
  if (!core)
    return {
      ...common,
      adoption: adoption(life.archive.rows, rows),
      resumed: life.recovered.map((x: Data) => x.proof),
      cuts: life.cuts.map((x: Data) => [x.completed, x.rawExit]),
      pages: collect("prokbot.pages").flatMap((o) =>
        o.pages.map((p: Data) => [p.observed.length, p.pages]),
      ),
    };
  const views = collect("secretary.pages").flatMap((p) => p.views);
  return {
    ...common,
    cycles: life.upkeep.distinct.length,
    resumed: life.sameDomain,
    cuts: life.cuts.map((x: Data) => [
      x.covered,
      x.sources.length,
      x.upperBound,
      x.complete,
      x.followingWire,
    ]),
    exits: life.points.map((p: Data) => [p.first, p.rawExit, p.natural]),
    pages: views.map((p) => [p.observed.length, p.pages]),
    ...(name === "S-X01-A" ? { stress: pages(resource, views[0], receipts.map(body), rows) } : {}),
  };
}

// Counterfactual Main tool continuations. Keep the observed first page and
// append the *shape* of the second page in the same turn. Synthetic cursors
// and call IDs are local width proxies only. No adapter or tool is invoked.
function pages(resource: string, view: Data, bodies: Data[], rows: ReturnType<typeof row>[]) {
  const chars = Array.from(resource),
    [one, two] = view.delivery;
  check(one && two && view.observed[0] === 0 && view.observed[1] === 2048, "CAPACITY_PAGES");
  const current = structuredClone(bodies[one.next - 1]);
  const start = JSON.parse(current.messages.at(-1).content);
  const pair = bodies[two.next - 1].messages.slice(-2);
  const tpl = JSON.parse(pair[1].content),
    step = start.length;
  check(
    start.version === "resource-pages-v1" &&
      start.offset === 0 &&
      step === 2048 &&
      tpl.offset === step &&
      start.body === chars.slice(0, step).join("") &&
      tpl.body === chars.slice(step, 2 * step).join(""),
    "CAPACITY_TEMPLATE",
  );
  const count = counter(),
    trace = [];
  const baseline = rows[one.next - 1];
  let prev = rows[one.next - 2].prompt;
  for (let i = 0; i < chars.length; i += step) {
    if (i) {
      const [a, t] = structuredClone(pair),
        fn = a.tool_calls[0].function;
      fn.arguments = JSON.stringify({
        ...JSON.parse(fn.arguments),
        cursor: JSON.parse(current.messages.at(-1).content).next_cursor,
      });
      a.tool_calls[0].id = t.tool_call_id = sha("tool" + i).slice(0, t.tool_call_id.length);
      const body = chars.slice(i, i + step).join("");
      t.content = JSON.stringify({
        ...tpl,
        offset: i,
        length: Math.min(step, chars.length - i),
        body,
        next_cursor: i + step >= chars.length ? null : sha("page" + (i + step)),
      });
      current.messages.push(a, t);
    }
    const prompt = count(current),
      tail = current.messages.slice(-2);
    const usage = prev + bytes(tail) + 256 + 32 * tail.length + baseline.world;
    const fallback = bytes(current) + 256 + baseline.world;
    check(i || (usage === baseline.input && prompt === baseline.prompt), "CAPACITY_FIRST_PAGE");
    const scenario = (n: number) =>
      capacity(true, "main", n, prompt, baseline.cap, baseline.tools, baseline.world);
    trace.push({
      page: i / step + 1,
      prompt,
      usage: scenario(usage),
      fallback: scenario(fallback),
    });
    prev = prompt;
  }
  return { model: "SAME_TURN_FIXED_PREFIX_SYNTHETIC", trace };
}

// W02 stopped before the ninth action's wire existed. The journal's final
// record digest is part of the sealed host watermark. Verify the entire chain
// back to genesis and resolve only content-addressed objects needed here.
export function liveW02(root: string) {
  deploymentGuard(repository, root);
  check(
    process.env.BENCHMARK_DISABLE_TARGET === "1" && process.env.BENCHMARK_DISABLE_JUDGE === "1",
    "CAPACITY_DISABLE",
  );
  const id = "issue8-w-20261214-02-pair.window.W-secretary";
  const seal = "c7ececcee1c7c7b2f437ae70f600c846f415582ee7b6e8c5ca8eeaf04dbef8e5";
  const v = verifyFormal(join(root, id), seal);
  const { plan, route } = v.frozen.spec;
  const dir = join(root, "live02");
  const status = pinned(
    join(dir, "replay-1.json"),
    "5d8a255f1412fc1c02d9ce00f32d57f377fc1f753a83546fa85e5645be3d7db1",
  );
  const stop = pinned(
    join(dir, "stop-check.json"),
    "ba5d9375a58c7896189e3fd8ec7249717b7c9661f0015ab6ba138e18c352ad02",
  );
  check(
    [stop, status].every((s) => s.id === id && s.seal === seal) &&
      stop.confirmed &&
      !status.resumable &&
      status.domain === v.frozen.spec.bindings.domain &&
      v.frozen.freeze === status.freeze &&
      status.total === v.frozen.spec.actions.length &&
      v.cursor === status.cursor &&
      v.seal.result === "INCOMPLETE" &&
      v.checkpoints.at(-1)?.dispatch === "UNKNOWN" &&
      plan.arm === "secretary" &&
      plan.run === id &&
      route.kind === "go" &&
      equal(pairProfile("secretary", 100000), plan.profile),
    "CAPACITY_LIVE_SCOPE",
  );
  const { collect, life, receipts, rows, body } = formalRows(v, false, true);
  const block = collect("secretary.block")[0],
    mark = block.watermark.value;
  const journal = read(join(dir, "journal.jsonl"));
  let previous = "0".repeat(64);
  const tx = journal
    .toString()
    .trimEnd()
    .split("\n")
    .map((line, i) => {
      const r = JSON.parse(line),
        data = Buffer.from(r.payload_b64, "base64"),
        t = JSON.parse(data.toString());
      check(
        sha(data) === r.sha256 && t.sequence === i + 1 && t.previous_digest === previous,
        "CAPACITY_JOURNAL",
      );
      previous = r.sha256;
      return t;
    });
  check(
    block.state === "CAPACITY_BLOCKED" && mark.sequence === tx.length && mark.digest === previous,
    "CAPACITY_WATERMARK",
  );
  function object(ref: Data) {
    check(/^[a-f0-9]{64}$/.test(ref.sha256), "CAPACITY_REF");
    return pinned(join(dir, "objects", ref.sha256), ref.sha256);
  }
  function event(n: number, name: string) {
    const e = tx[n - 1].log_records.find((x: Data) => x.event_type === name);
    check(e, "CAPACITY_EVENT");
    return object(e.payload);
  }
  const job = object(tx[384].mutations[0].snapshot);
  const stalled = event(386, "consciousness.maintenance_stalled");
  const blocked = event(420, "model.capacity_blocked"),
    b = blocked.request_budget;
  const ms = object(blocked.request_ref).messages;
  const delivery = collect("secretary.delivery");
  const main = receipts[28];
  const decisions = [271, 342, 392, 419].map((n) => {
    const d = event(n, "context.maintenance_decision");
    return [n, d.band, d.budget.estimated_tokens];
  });
  const cuts = tx
    .filter((t) => t.log_records.some((x: Data) => x.event_type === "context.compacted"))
    .map((t) => t.sequence);
  check(
    job.state === "FAILED" &&
      job.id === event(385, "consciousness.failed").job_id &&
      ["INVALID_WorkItem", "unfulfilled_commitments", "task_refs"].every((s) =>
        job.validation_errors.join(" ").includes(s),
      ) &&
      Date.parse(job.next_attempt_at) > Date.parse(tx[419].committed_at) &&
      main.finish === "length" &&
      main.assistantToolCalls.length === 0 &&
      !body(main).messages.some((m: Data) => m.role === "tool") &&
      main.responseIDs.includes(ms[4].responseId) &&
      ms[4].stopReason === "length" &&
      ms.at(-1).content === delivery.at(-1)!.delivery.text &&
      equal(
        ms.map((m: Data) => m.role),
        ["system", "user", "assistant", "user", "assistant", "user", "user", "user"],
      ) &&
      equal(event(419, "context.maintenance_decision").budget, b) &&
      blocked.sent === false,
    "CAPACITY_BLOCK",
  );
  const raw = bytes({ model: blocked.model, messages: ms });
  const world = [
    ...ms[0].content.matchAll(
      /<(?:derived-world-profile|world-recall-data)>[\s\S]*?<\/(?:derived-world-profile|world-recall-data)>/g,
    ),
  ].reduce((n, m) => n + Buffer.byteLength(m[0]), 0);
  check(
    b.count_source === "conservative_fallback" &&
      b.world_reserve_tokens === 6144 - world &&
      b.estimated_tokens === raw + 256 + 32 * ms.length + b.world_reserve_tokens,
    "CAPACITY_PREFLIGHT",
  );
  // No actual usage for this request. Use the verified estimate to calculate
  // its fixed-shape floor and never include it in the provider totals.
  const c = capacity(
    true,
    b.role,
    b.estimated_tokens,
    0,
    b.effective_output_tokens,
    b.tool_reserve_tokens,
    b.world_reserve_tokens,
  );
  check(
    c.usable === b.usable_input_tokens && b.safety_margin_tokens === c.safety && c.remaining < 0,
    "CAPACITY_MARGIN",
  );
  const stats = summary(rows);
  const sum = (f: (u: Data) => number) => receipts.reduce((n, w) => n + f(w.usage), 0);
  return {
    seal,
    freeze: v.frozen.freeze,
    journal: sha(journal),
    cursor: v.cursor,
    total: status.total,
    deliveries: delivery.length,
    ...stats,
    provider: {
      cached: sum((u) => u.prompt_tokens_details.cached_tokens),
      output: sum((u) => u.completion_tokens),
      reasoning: sum((u) => u.completion_tokens_details.reasoning_tokens),
      peakTotal: Math.max(...receipts.map((w) => w.usage.total_tokens)),
      peakWithReserves: Math.max(...rows.map((r) => r.prompt + r.output + r.tools + r.safety)),
    },
    cuts,
    decisions,
    cycles: life.upkeep.cycles.map((x: Data) => [x.status, x.latest.source_boundary.end_sequence]),
    stalled: [stalled.covered_event_sequence, stalled.target],
    next: job.next_attempt_at,
    blocked: {
      sent: false,
      raw,
      messages: ms.length,
      world: c.world,
      input: c.input,
      usable: c.usable,
      need: c.need,
      remaining: c.remaining,
      floor: c.floor,
      withoutLastReply: c.input - bytes(ms[4]) - 1 - 32,
      fixedShape: [100000, c.floor - 1, c.floor, 128000].map((window) => {
        const usable = window - Math.max(2048, Math.ceil(window / 20)) - c.output - c.tools;
        return {
          window,
          usable,
          remaining: usable - c.input,
          normal: Math.ceil(0.6 * usable),
          forced: Math.ceil(0.8 * usable),
        };
      }),
    },
  };
}
