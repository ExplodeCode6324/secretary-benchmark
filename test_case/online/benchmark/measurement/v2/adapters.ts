import type { Arm, TargetFactory } from './contract.ts';
import {
  createSecretaryV2TargetFactory,
  SECRETARY_CONTEXT_EXIT_LIMITATION,
  type SecretaryAdapterOptions,
} from './secretary-adapter.ts';
import {
  createPiV2TargetFactory,
  PI_CONTEXT_EXIT_MECHANISM,
  type PiAdapterOptions,
} from './pi-adapter.ts';
import {
  canonicalJson,
  createProkBotV2TargetFactory,
  deepEqualJson,
  evaluateProkBotMcpExposure,
  extractRelayedMcpToolSchemas,
  isFreshHostMcpStatus,
  PROKBOT_C3_CAPACITY_POLICY,
  PROKBOT_CONTEXT_EXIT_LIMITATION,
  PROKBOT_MCP_BRIDGE_REBUILD_ATTEMPTS,
  PROKBOT_SANDBOX_EXPOSURE_NOTE,
  ProkBotMcpProvenanceMatcher,
  readOnlyDiagnosticKey,
  rebuildBridgeWithBoundedAttempts,
  type BridgeRebuildAttemptRecord,
  type BridgeRebuildSteps,
  type ProkBotAdapterOptions,
} from './prokbot-adapter.ts';

export interface V2AdapterRegistryOptions {
  /** Shared API key kept in caller closure (optional when using local scripted endpoint). */
  apiKey?: string;
  secretary?: SecretaryAdapterOptions;
  pi?: PiAdapterOptions;
  prokbot?: ProkBotAdapterOptions;
}

/**
 * Create the complete D2 TargetFactory registry for all three native arms:
 * Secretary, ProkBot, and pi + pi-hermes-memory.
 */
export function createV2TargetFactories(
  options: V2AdapterRegistryOptions = {},
): Record<Arm, TargetFactory> {
  return {
    secretary: createSecretaryV2TargetFactory({
      apiKey: options.apiKey,
      ...options.secretary,
    }),
    prokbot: createProkBotV2TargetFactory({
      apiKey: options.apiKey,
      ...options.prokbot,
    }),
    pi: createPiV2TargetFactory({
      apiKey: options.apiKey,
      ...options.pi,
    }),
  };
}

export const V2_NATIVE_LIMITATIONS = {
  secretary: [SECRETARY_CONTEXT_EXIT_LIMITATION],
  pi: [] as const,
  prokbot: [PROKBOT_CONTEXT_EXIT_LIMITATION],
} as const;

export const V2_EXPOSURE_NOTES = {
  prokbot: PROKBOT_SANDBOX_EXPOSURE_NOTE,
} as const;

export {
  canonicalJson,
  createSecretaryV2TargetFactory,
  createPiV2TargetFactory,
  createProkBotV2TargetFactory,
  deepEqualJson,
  evaluateProkBotMcpExposure,
  extractRelayedMcpToolSchemas,
  isFreshHostMcpStatus,
  PROKBOT_C3_CAPACITY_POLICY,
  PROKBOT_MCP_BRIDGE_REBUILD_ATTEMPTS,
  ProkBotMcpProvenanceMatcher,
  readOnlyDiagnosticKey,
  rebuildBridgeWithBoundedAttempts,
  SECRETARY_CONTEXT_EXIT_LIMITATION,
  PI_CONTEXT_EXIT_MECHANISM,
  PROKBOT_CONTEXT_EXIT_LIMITATION,
  PROKBOT_SANDBOX_EXPOSURE_NOTE,
};
export type { BridgeRebuildAttemptRecord, BridgeRebuildSteps };
