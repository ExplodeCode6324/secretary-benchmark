import type { RunResult } from '../../v2/contract.ts';
import { requireThat } from '../../../io.ts';

type Wire = {
  id: string;
  seq: number;
  startedAt: string;
  finishedAt: string;
  request: string;
  response: string;
  model: string;
  servedModel: string | null;
  http: number | null;
  complete: boolean;
  requestBytes: number;
  maxTokens: number | null;
  usage?: {
    prompt_tokens?: number;
    completion_tokens?: number;
    prompt_tokens_details?: { cached_tokens?: number };
    completion_tokens_details?: { reasoning_tokens?: number };
  };
};
type Payload = {
  call: string;
  context: string;
  sha: string;
  estimate: number;
  method: string;
  role?: string;
  budget?: {
    effective_context_window: number;
    usable_input_tokens: number;
    effective_output_tokens: number;
    tool_reserve_tokens: number;
    safety_margin_tokens: number;
  };
};
type Native = {
  wire: Wire[];
  sessions: { sha: string; compactions: number }[];
  core: null | {
    payloads: Payload[];
    crops: number;
    readResults: { sequence: number; tool: string; source: string | null; eventType?: string }[];
    jobs: Record<
      string,
      {
        kind: string;
        stages: {
          revision: number;
          state: string;
          mode?: string;
          merged?: boolean;
          next_attempt_at?: string;
        }[];
      }
    >;
  };
};

export function counts(values: string[]) {
  const result: Record<string, number> = Object.create(null);
  for (const key of values) result[key] = (result[key] ?? 0) + 1;
  return result;
}
function tokens(n: unknown, min = 0) {
  return typeof n === 'number' && Number.isSafeInteger(n) && n >= min ? n : null;
}

export function diagnostics(run: RunResult, native: Native | undefined) {
  const { arm, id } = run.run;
  const final = run.final,
    cap = final?.capacity ?? run.initial?.capacity;
  const window = tokens(cap?.contextWindow, 1);
  const core = native?.core;
  const wire = native?.wire ?? [];
  const reqs = counts(wire.map((x) => x.request));
  const payloads = core?.payloads ?? [];
  const requests = wire.map(({ usage: u, ...r }) => {
    const matches = payloads.filter((p) => p.sha === r.request);
    // Retries may have byte-identical payloads. Never infer a call ID from their order.
    const p = matches.length === 1 && reqs[r.request] === 1 ? matches[0] : undefined;
    const budget = p?.budget;
    const prompt = r.complete && r.http === 200 ? tokens(u?.prompt_tokens, 1) : null;
    const cache = tokens(u?.prompt_tokens_details?.cached_tokens);
    const cached = cache !== null && prompt !== null && cache <= prompt ? cache : null;
    const output = prompt === null ? null : tokens(u?.completion_tokens);
    const thinking = tokens(u?.completion_tokens_details?.reasoning_tokens);
    return {
      ...r,
      role: p?.role ?? null,
      call: p?.call ?? null,
      context: p?.context ?? null,
      association: p ? 'EXACT_BYTES' : matches.length ? 'AMBIGUOUS' : 'NO_NATIVE_MATCH',
      estimate: tokens(p?.estimate, 1),
      method: p?.method ?? null,
      effectiveWindow: tokens(budget?.effective_context_window, 1),
      usableInput: tokens(budget?.usable_input_tokens, 1),
      safety: tokens(budget?.safety_margin_tokens),
      toolReserve: tokens(budget?.tool_reserve_tokens),
      nativeOutput: tokens(budget?.effective_output_tokens, 1),
      prompt,
      cached,
      uncached: cached === null || prompt === null ? null : prompt - cached,
      cacheWrite: null,
      output,
      reasoning: thinking !== null && output !== null && thinking <= output ? thinking : null,
      fraction: prompt && window ? prompt / window : null,
      latencyMs: tokens(Date.parse(r.finishedAt) - Date.parse(r.startedAt)),
    };
  });
  const events = [
    run.initial,
    ...run.deliveries.map((d) => d.observation?.evidence),
    ...run.snapshots.map((s) => s.evidence),
    run.final,
  ];
  const waits = new Map<string, { kind: string; status: string; actions: string[] }>();
  for (const event of events)
    for (const a of event?.parkedApproval?.activities ?? []) {
      waits.set(a.id, { kind: a.kind, status: a.status, actions: a.actions });
    }
  const jobs =
    final?.maintenance?.map((m) => ({
      id: m.id,
      completed: m.completed,
      ordinary: m.ordinary,
      kind:
        arm === 'pi'
          ? (m.id.split('-')[1] ?? 'unknown')
          : m.id.startsWith('extraction:')
            ? 'extraction'
            : (m.evidence.match(/mode=(\w+)/)?.[1] ?? 'unknown'),
    })) ?? null;
  const boundaries = run.boundaries.map((b) => ({
    id: b.id,
    kind: b.kind,
    status: b.status,
    liveRequest: b.rawExit?.live_request ?? b.evidence?.rawExit?.live_request ?? null,
    hostAssembly: b.rawExit?.host_context_assembly ?? b.evidence?.rawExit?.host_context_assembly ?? null,
    naturalExit: 'UNRESOLVED',
  }));
  const calls = new Set(requests.map((r) => r.id));
  requireThat(calls.size === requests.length, 'DUPLICATE_WIRE_CALL');
  return {
    id,
    arm,
    repeat: run.run.repeat,
    complete: run.complete,
    window,
    catalog: cap?.source ?? null,
    requests,
    wireObserved: !!native,
    nativeCalls: core?.payloads.length ?? null,
    jobHistory: core?.jobs ?? null,
    committedCrops: core?.crops ?? null,
    piSessions: native?.sessions ?? [],
    jobs,
    parked: events.some((e) => e?.parkedApproval) ? Object.fromEntries(waits) : null,
    approvalAtCutoff: final?.parkedApproval?.waiting ?? null,
    readResults: core?.readResults ?? null,
    sourceSignals:
      final?.sourceReads?.map((r) => ({
        input: r.inputId,
        sequence: r.sequence,
        model: r.modelInitiated,
        tool: r.evidence.split('@')[0],
      })) ?? null,
    resourceReads: final?.resourceReads ?? null,
    boundaries,
    effects:
      final?.effects.map((e) => ({
        id: e.id,
        operation: e.operation,
        origin: e.origin,
        outcome: e.outcome,
        timeout: e.write_applied_before_timeout ?? null,
        model: e.model_performed,
      })) ?? null,
  };
}

export function summarizeRuns(runs: ReturnType<typeof diagnostics>[]) {
  const all = runs.flatMap((r) => r.requests);
  const maximum = (values: (number | null)[]) =>
    values.reduce<number | null>((m, n) => (n === null ? m : m === null ? n : Math.max(m, n)), null);
  const jobs = runs.flatMap((r) => r.jobs ?? []);
  const history = runs.flatMap((r) => Object.values(r.jobHistory ?? {}));
  return {
    plannedRuns: runs.length,
    completeRuns: runs.filter((r) => r.complete).length,
    windows: counts(runs.map((r) => String(r.window))),
    requestRuns: runs.filter((r) => r.wireObserved).length,
    plannedCalls: null,
    capturedRequests: all.length,
    byRole: counts(all.map((r) => r.role ?? 'UNKNOWN')),
    transport: counts(
      all.map((r) => [r.http ?? 'UNKNOWN', r.complete ? 'COMPLETE' : 'INCOMPLETE'].join('/')),
    ),
    associations: counts(all.map((r) => r.association)),
    usage: all.filter((r) => r.prompt !== null).length,
    cache: all.filter((r) => r.cached !== null).length,
    estimates: all.filter((r) => r.estimate !== null).length,
    peakEstimate: maximum(all.map((r) => r.estimate)),
    effective: counts(all.map((r) => String(r.effectiveWindow))),
    peakPrompt: maximum(all.map((r) => r.prompt)),
    peakWindowFraction: maximum(all.map((r) => r.fraction)),
    maintenanceRuns: runs.filter((r) => r.jobs !== null).length,
    signals: counts(jobs.map((j) => j.kind)),
    completedSignals: counts(jobs.filter((j) => j.completed).map((j) => j.kind)),
    jobStates: counts(
      history.map((j) => [j.kind, j.stages.at(-1)?.mode, j.stages.at(-1)?.state].filter(Boolean).join('/')),
    ),
    cropObservable: runs.filter((r) => r.committedCrops !== null).length,
    crops: runs.some((r) => r.committedCrops !== null)
      ? runs.reduce((s, r) => s + (r.committedCrops ?? 0), 0)
      : null,
    piSessionRuns: runs.filter((r) => r.piSessions.length).length,
    piCompactionRecords: runs.some((r) => r.piSessions.length)
      ? runs.flatMap((r) => r.piSessions).reduce((n, s) => n + s.compactions, 0)
      : null,
    parkedObservable: runs.filter((r) => r.parked !== null).length,
    parkedAtCutoff: runs.some((r) => r.approvalAtCutoff !== null)
      ? runs.filter((r) => r.approvalAtCutoff === true).length
      : null,
    retryScheduled: counts(history.filter((j) => j.stages.at(-1)?.next_attempt_at).map((j) => j.kind)),
    parkedKinds: counts(runs.flatMap((r) => Object.values(r.parked ?? {})).map((a) => a.kind)),
    readObservable: runs.filter((r) => r.sourceSignals !== null).length,
    readSignals: counts(runs.flatMap((r) => r.sourceSignals ?? []).map((r) => r.tool)),
    readResults: counts(runs.flatMap((r) => r.readResults ?? []).map((r) => r.tool)),
    originalSlices: runs.some((r) => r.readResults !== null)
      ? counts(
          runs
            .flatMap((r) => r.readResults ?? [])
            .filter((r) => r.source)
            .map((r) => r.eventType!),
        )
      : null,
    boundaries: counts(runs.flatMap((r) => r.boundaries.map((b) => b.kind + '/' + b.status))),
    boundarySnapshotLive: counts(
      runs.flatMap((r) =>
        r.boundaries.filter((b) => b.kind === 'context_exit').map((b) => b.liveRequest ?? 'UNKNOWN'),
      ),
    ),
  };
}
