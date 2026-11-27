export const PI_RUNTIME_SCHEMA = "benchmark-pi-runtime-v1";

export const PI_RUNTIME_PACKAGE_SHA256 =
  "d0dada0a493cb4f2acacd4902b9cd2a91bcae12bb706cd65cf9e0516ce578e9f";
export const PI_RUNTIME_LOCKFILE_SHA256 =
  "f8862c87b7c7e98ab3aece6fe2325886752dfe8a43ac237ac2ccf25b012c3bd3";

export const PI_CODING_AGENT_PACKAGE = "@earendil-works/pi-coding-agent";
export const PI_CODING_AGENT_VERSION = "0.87.0";
export const PI_CODING_AGENT_ORIGIN = "https://github.com/earendil-works/pi";
export const PI_CODING_AGENT_COMMIT =
  "16787ad5b2dc748047f314ca1bfe7708f30f54f3";
export const PI_CODING_AGENT_INTEGRITY =
  "sha512-S9JJVGHya/h0e0M+zwPTB6RkPe7PmLLqfBUTssFYW5mxAti6oZEILn4jvaUImENRC3U9RwXAB6H4gw8xj2J0GQ==";
export const PI_CLI_BUNDLE_REL =
  "node_modules/@earendil-works/pi-coding-agent/dist/bundle/cli.js";
export const PI_CLI_BUNDLE_SHA256 =
  "e79626f2dd6f94aa45d30f3fa63cd84319a6eefcd150b353cfaf274366926774";

export const PI_AI_PACKAGE = "@earendil-works/pi-ai";
export const PI_AI_VERSION = "0.87.0";
export const PI_AI_INTEGRITY =
  "sha512-lbRm+EMY6Jx3l+HLpbqbm9Yrhkc5u7EffLk2id+zJQEoBuR5I+tijGiZU8zlnuuCclmQOgH0PVjL9PLbeqJ9MQ==";
export const PI_AI_DEEPSEEK_CATALOG_REL =
  "node_modules/@earendil-works/pi-ai/dist/providers/data/deepseek.json";
export const PI_AI_DEEPSEEK_CATALOG_SHA256 =
  "549a7ddbdcfd4c59272f1ea9c7d6d9a70bbbfccad3df3a75fb16d6918ac54d0d";

export const PI_TUI_PACKAGE = "@earendil-works/pi-tui";
export const PI_TUI_VERSION = "0.87.0";
export const PI_TUI_INTEGRITY =
  "sha512-7gTC0XOgQfVWg4yGxwHINBpCnGl9p4KEC7PXIc8gAwc/cyxSW4VuFQrp+r1YD3oM+rBkoepKwAt6w6+VJ7BCaw==";

export const PI_CHORD_PACKAGE = "@earendil-works/chord";
export const PI_CHORD_VERSION = "0.87.0";
export const PI_CHORD_INTEGRITY =
  "sha512-t8QOTf0GTHrsDSfcdtXuA9RCkh6mnR4l25N0SM/sgH7Ih25jH4tGXNbkGs9MWpV5xTu9MRPj4A7Zn1UEwQm9+g==";

export const PI_TELEMETRY_PACKAGE = "@earendil-works/pi-telemetry";
export const PI_TELEMETRY_VERSION = "0.87.0";
export const PI_TELEMETRY_INTEGRITY =
  "sha512-IEUMnV6mgHyOMfAxa4CKXoBKKfHM8KxNjbXWM4Bps/iLJcFMf8hQsEZ+95VnVTc7C0cU77Rmdxt773C35jb5AA==";

export const PI_AGENT_CORE_PACKAGE = "@earendil-works/pi-agent-core";
export const PI_AGENT_CORE_VERSION = "0.87.0";

export const PI_HERMES_MEMORY_PACKAGE = "pi-hermes-memory";
export const PI_HERMES_MEMORY_VERSION = "0.11.0";
export const PI_HERMES_MEMORY_ORIGIN =
  "https://github.com/chandra447/pi-hermes-memory";
export const PI_HERMES_MEMORY_COMMIT =
  "ccdae89064e52a72a1cf55043e7a21964108fa31";
export const PI_HERMES_MEMORY_INTEGRITY =
  "sha512-pIcq59OHDCOuwBIsEz+dkFE9hbpso0xOsZjk4smkSmGVYJrR1xqdzPg8h2XHZjb+KfCwlvvuabowefQY+hMnHw==";
export const PI_HERMES_MEMORY_ENTRY_REL =
  "node_modules/pi-hermes-memory/src/index.ts";
export const PI_HERMES_MEMORY_SRC_REL = "node_modules/pi-hermes-memory/src";
export const PI_HERMES_MEMORY_SRC_FILE_COUNT = 57;
export const PI_HERMES_MEMORY_SRC_TREE_SHA256 =
  "c6af56cec2918a7e75195558300f4621f1c0177045a91cd4d25882afd0ed81c3";

export const PI_NODE_MIN_MAJOR = 22;
export const PI_NODE_MIN_MINOR = 19;

export const PI_DEFAULT_PROVIDER = "deepseek";
export const PI_DEFAULT_MODEL_ID = "deepseek-flash";
export const PI_DEFAULT_MODEL_REF = `${PI_DEFAULT_PROVIDER}/${PI_DEFAULT_MODEL_ID}`;
export const PI_DEFAULT_THINKING = "low";
export const PI_DEFAULT_CONTEXT_WINDOW = 32768;
export const PI_DEFAULT_MAX_TOKENS = 4096;

/** Exact tools registered by pi-hermes-memory with --no-builtin-tools and skillsEnabled: false. */
export const PI_EXPECTED_MAIN_TOOLS = [
  "memory_add",
  "memory_replace",
  "memory_remove",
  "memory_search",
  "session_search",
] as const;

export const PI_CHILD_ALLOWED_TOOLS = [
  "memory_add",
  "memory_replace",
  "memory_remove",
] as const;

export const PI_CHILD_ALLOWED_TOOLS_CSV = PI_CHILD_ALLOWED_TOOLS.join(",");
export const PI_CHILD_EXCLUDE_TOOLS = "mcp__*";

export const PI_PINNED_NPM_INTEGRITIES: Readonly<Record<string, { version: string; integrity: string }>> =
  Object.freeze({
    [PI_CODING_AGENT_PACKAGE]: {
      version: PI_CODING_AGENT_VERSION,
      integrity: PI_CODING_AGENT_INTEGRITY,
    },
    [PI_AI_PACKAGE]: {
      version: PI_AI_VERSION,
      integrity: PI_AI_INTEGRITY,
    },
    [PI_TUI_PACKAGE]: {
      version: PI_TUI_VERSION,
      integrity: PI_TUI_INTEGRITY,
    },
    [PI_CHORD_PACKAGE]: {
      version: PI_CHORD_VERSION,
      integrity: PI_CHORD_INTEGRITY,
    },
    [PI_TELEMETRY_PACKAGE]: {
      version: PI_TELEMETRY_VERSION,
      integrity: PI_TELEMETRY_INTEGRITY,
    },
    [PI_HERMES_MEMORY_PACKAGE]: {
      version: PI_HERMES_MEMORY_VERSION,
      integrity: PI_HERMES_MEMORY_INTEGRITY,
    },
  });

export function versionedRuntimeDirName(
  nodeModules = process.versions.modules,
  platform = process.platform,
  arch = process.arch,
): string {
  return `pi-${PI_CODING_AGENT_VERSION}-hermes-${PI_HERMES_MEMORY_VERSION}-node${nodeModules}-${platform}-${arch}`;
}

export function assertMinimumNodeVersion(version = process.versions.node): void {
  const parts = version.split(".").map((n) => Number.parseInt(n, 10));
  const major = parts[0] ?? 0;
  const minor = parts[1] ?? 0;
  if (
    !Number.isFinite(major) ||
    !Number.isFinite(minor) ||
    major < PI_NODE_MIN_MAJOR ||
    (major === PI_NODE_MIN_MAJOR && minor < PI_NODE_MIN_MINOR)
  ) {
    throw Error(
      `PI_UNSUPPORTED_NODE_VERSION: expected >=${PI_NODE_MIN_MAJOR}.${PI_NODE_MIN_MINOR}.0, got ${version}`,
    );
  }
}
