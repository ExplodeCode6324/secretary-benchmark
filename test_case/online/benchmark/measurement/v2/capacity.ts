import fs from 'node:fs';
import path from 'node:path';
import type { Api, Model } from '@earendil-works/pi-ai';
import { getModel } from '@earendil-works/pi-ai/compat';
import type { Capacity, ModelRoute } from './contract.ts';

export interface ResolvedModelCapacity {
  capacity: Capacity;
  model: Model<Api>;
}

interface CatalogFileShape {
  [api: string]: Record<string, Model<Api>>;
}

function readCatalogModel(
  catalogDir: string,
  provider: string,
  modelId: string,
): Model<Api> | undefined {
  const filePath = path.join(catalogDir, `${provider}.json`);
  if (!fs.existsSync(filePath)) return undefined;
  const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8')) as CatalogFileShape;
  for (const entries of Object.values(parsed)) {
    if (entries && typeof entries === 'object' && entries[modelId]) {
      return structuredClone(entries[modelId]);
    }
  }
  return undefined;
}

function lookupCatalogModel(
  provider: string,
  modelId: string,
  piRuntimeDir?: string,
): { model: Model<Api>; source: string } | undefined {
  if (piRuntimeDir) {
    const dir = path.join(
      piRuntimeDir,
      'node_modules/@earendil-works/pi-ai/dist/providers/data',
    );
    const hit = readCatalogModel(dir, provider, modelId);
    if (hit) {
      return {
        model: hit,
        source: `pi-ai@0.87.0-runtime-catalog:${provider}/${modelId}`,
      };
    }
  }
  const compatHit = getModel(
    provider as Parameters<typeof getModel>[0],
    modelId as never,
  );
  if (compatHit && compatHit.id === modelId && compatHit.provider === provider) {
    return {
      model: structuredClone(compatHit),
      source: `pi-ai@0.87.0-catalog:${provider}/${modelId}`,
    };
  }
  return undefined;
}

/**
 * Resolve pinned pi-ai catalogue capacity without any legacy 32768/4096 clamp.
 * Falls back to pinned deepseek-v4.1-flash / deepseek-flash catalogue entry when
 * a local scripted route uses a non-catalogue alias, recording explicit source.
 */
export function resolveNativeCapacity(
  work: ModelRoute,
  options: { piRuntimeDir?: string; servedModel?: string } = {},
): ResolvedModelCapacity {
  const direct = lookupCatalogModel(work.provider, work.model, options.piRuntimeDir);
  if (direct) {
    return {
      model: direct.model,
      capacity: {
        provider: work.provider,
        requestedModel: work.model,
        ...(options.servedModel ? { servedModel: options.servedModel } : {}),
        contextWindow: direct.model.contextWindow,
        maxTokens: direct.model.maxTokens,
        source: direct.source,
      },
    };
  }

  // Known OpenCode Go / DeepSeek canonical alias lookup in pinned catalogue
  const aliasCandidates: Array<[string, string]> = [
    ['opencode-go', 'deepseek-v4.1-flash'],
    ['deepseek', 'deepseek-flash'],
  ];
  for (const [prov, id] of aliasCandidates) {
    const hit = lookupCatalogModel(prov, id, options.piRuntimeDir);
    if (hit) {
      const model: Model<Api> = {
        ...hit.model,
        provider: work.provider,
        id: work.model,
        name: `${work.model} (catalog-template:${prov}/${id})`,
      };
      return {
        model,
        capacity: {
          provider: work.provider,
          requestedModel: work.model,
          ...(options.servedModel ? { servedModel: options.servedModel } : {}),
          contextWindow: model.contextWindow,
          maxTokens: model.maxTokens,
          source: `pi-ai@0.87.0-catalog-template:${prov}/${id}`,
        },
      };
    }
  }

  throw Error(
    `PINNED_PI_AI_CATALOG_UNAVAILABLE: could not resolve capacity for ${work.provider}/${work.model}`,
  );
}

/**
 * Guard against legacy 32768/4096 artificial clamping on catalogue-backed models.
 */
export function assertNotLegacyClamped(capacity: Capacity): void {
  if (
    capacity.source.startsWith('pi-ai@0.87.0') &&
    capacity.contextWindow === 32768 &&
    capacity.maxTokens === 4096
  ) {
    throw Error(
      `LEGACY_CAPACITY_CLAMP_FORBIDDEN: ${capacity.provider}/${capacity.requestedModel} clamped to 32768/4096`,
    );
  }
}
