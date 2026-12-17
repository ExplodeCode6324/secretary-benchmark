import { requireThat as check } from "../../io.ts";
import { parseObject } from "./wire.ts";
export function serviceVersion(raw: string, stream: boolean) {
  const frames = stream
    ? raw
        .split(/\r?\n/)
        .filter((l) => l.startsWith("data:") && l.slice(5).trim() !== "[DONE]")
        .map((l) => parseObject(l.slice(5)))
    : [parseObject(raw)];
  const versions = new Set<string>();
  for (const f of frames)
    if (f.model_version != null) {
      check(
        typeof f.model_version === "string" && f.model_version.trim(),
        "FORMAL_INVALID_VERSION",
      );
      versions.add(f.model_version);
    }
  check(versions.size <= 1, "FORMAL_SERVICE_VERSION_DRIFT");
  return [...versions][0] ?? "UNKNOWN";
}
