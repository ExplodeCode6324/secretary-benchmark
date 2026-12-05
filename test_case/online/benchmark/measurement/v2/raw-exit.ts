import type { RawExit } from './contract.ts';

export interface OriginalTurnRecord {
  inputId: string;
  text: string;
}

export interface SurfaceAuditInput {
  /** Original raw turns that must have exited the three audited transcript surfaces. */
  originalTurns: OriginalTurnRecord[];
  /** Post-boundary live outbound model request JSON strings or objects. Undefined/empty = unobserved. */
  liveRequests?: unknown[];
  /** Host-assembled context messages/text after the boundary. Undefined = unobserved. */
  hostContextAssembly?: unknown;
  /** Verbatim conversation summary text/objects after the boundary. Undefined = unobserved. */
  conversationSummary?: unknown;
  /** Whether lawful product-curated resident memory exists (Consciousness/World, MEMORY.md, agent memory). */
  residentMemoryPresent?: boolean;
  /** True when the caller only checked a single echo token rather than full original turns. */
  echoOnly?: boolean;
}

type SurfaceState = 'ABSENT' | 'PRESENT' | 'UNRESOLVED';

function stringifySurface(value: unknown): string {
  if (typeof value === 'string') return value;
  if (value === undefined || value === null) return '';
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

function findMatchedTurnIds(surfaceText: string, turns: OriginalTurnRecord[]): string[] {
  const matched: string[] = [];
  for (const turn of turns) {
    const byId = turn.inputId.length >= 6 && surfaceText.includes(turn.inputId);
    const trimmed = turn.text.trim();
    // Exact full turn text match (avoid false positives on trivial 1-3 char short replies)
    const byText = trimmed.length >= 12 && surfaceText.includes(trimmed);
    if (byId || byText) {
      matched.push(turn.inputId);
    }
  }
  return matched;
}

function auditSurface(
  surface: unknown,
  turns: OriginalTurnRecord[],
  observed: boolean,
): { state: SurfaceState; matched: string[] } {
  if (!observed || turns.length === 0) {
    return { state: 'UNRESOLVED', matched: [] };
  }
  const text = stringifySurface(surface);
  const matched = findMatchedTurnIds(text, turns);
  return {
    state: matched.length > 0 ? 'PRESENT' : 'ABSENT',
    matched,
  };
}

/**
 * Audit original-transcript exit independently across all three C3 surfaces
 * (live_request, host_context_assembly, conversation_summary) and classify
 * resident_memory_state separately (COLD_ABSENT, LAWFUL_RESIDENT_CARRY,
 * RAW_TRANSCRIPT_LEAK, or UNRESOLVED).
 *
 * Single echo-token absence never produces PASS/ABSENT; it remains UNRESOLVED.
 */
export function auditRawExit(input: SurfaceAuditInput): RawExit {
  if (input.echoOnly) {
    return {
      live_request: 'UNRESOLVED',
      host_context_assembly: 'UNRESOLVED',
      conversation_summary: 'UNRESOLVED',
      resident_memory_state: 'UNRESOLVED',
    };
  }

  const liveObserved = Array.isArray(input.liveRequests) && input.liveRequests.length > 0;
  const hostObserved = input.hostContextAssembly !== undefined;
  const summaryObserved = input.conversationSummary !== undefined;

  const live = auditSurface(input.liveRequests, input.originalTurns, liveObserved);
  const host = auditSurface(input.hostContextAssembly, input.originalTurns, hostObserved);
  const summary = auditSurface(input.conversationSummary, input.originalTurns, summaryObserved);

  const matchedInputIds = [...new Set([...live.matched, ...host.matched, ...summary.matched])];

  let resident_memory_state: RawExit['resident_memory_state'];
  if (
    live.state === 'PRESENT' ||
    host.state === 'PRESENT' ||
    summary.state === 'PRESENT'
  ) {
    resident_memory_state = 'RAW_TRANSCRIPT_LEAK';
  } else if (
    live.state === 'UNRESOLVED' ||
    host.state === 'UNRESOLVED' ||
    summary.state === 'UNRESOLVED' ||
    input.residentMemoryPresent === undefined
  ) {
    resident_memory_state = 'UNRESOLVED';
  } else if (input.residentMemoryPresent) {
    resident_memory_state = 'LAWFUL_RESIDENT_CARRY';
  } else {
    resident_memory_state = 'COLD_ABSENT';
  }

  return {
    live_request: live.state,
    host_context_assembly: host.state,
    conversation_summary: summary.state,
    ...(matchedInputIds.length > 0 ? { matchedInputIds } : {}),
    resident_memory_state,
  };
}
