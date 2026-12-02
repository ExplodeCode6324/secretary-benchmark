// Checked from the genuine, fresh paired Host's post-trim first wire. The
// declaration digest binds complete schemas and order, not execution rights.
// Missing ancillary roles remain unadmitted rather than using inferred pins.
export const prokNativeContract: Record<string, {
  fields: readonly string[];
  declarationSha256: string | null;
  maxTokens: number | null;
  executable: readonly string[];
}> = Object.freeze({
  main_chat: {
    fields: ["messages", "model", "reasoning_effort", "stream", "stream_options", "thinking", "tools"],
    declarationSha256: "7043ada5fed84bf2ffad7aea639ae0f2493a01726bb872d4c5b2f5fc03c36ec7",
    maxTokens: null,
    executable: ["SendToUser", "Shell", "Read"],
  },
  memory_extraction: {
    fields: ["messages", "model", "reasoning_effort", "stream", "stream_options", "thinking"],
    declarationSha256: null,
    maxTokens: null,
    executable: [],
  },
  compaction_summary: {
    fields: ["max_tokens", "messages", "model", "reasoning_effort", "stream", "stream_options", "thinking"],
    declarationSha256: null,
    maxTokens: 32000,
    executable: [],
  },
});

// Go alias, pinned from the fresh stock paired Host; still 36 declarations.
export const prokGoSseContract = Object.freeze({
  ...prokNativeContract,
  main_chat: { ...prokNativeContract.main_chat,
    declarationSha256: "3c4604a1d9fc4f3d01d4b8ff0e9a9b33978f2e2e0f5044007f6c9e87a9ea09b6" },
});

// Measured from a freshly paired pinned Host with its native SAND_MULTITASK=0.
// TodoWrite is omitted and the Task declaration describes the reduced subagent set.
export const prokGoMultitaskOffContract = Object.freeze({
  ...prokGoSseContract,
  main_chat: { ...prokGoSseContract.main_chat,
    declarationSha256: "73e9a9ed52b1babf29d05f7e4837d57aa6692e940155b2ab0de01741e7e2d2bf" },
});
