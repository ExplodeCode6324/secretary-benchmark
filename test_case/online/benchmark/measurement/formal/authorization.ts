import { timed, type RetryTiming } from "../v3/secretary/retry-timing.ts";
import { execFileSync } from "node:child_process";

import { requireThat, repository, deploymentGuard, sha } from "../../io.ts";
import { readCredential } from "../v3/runtime/store.ts";
import { sourceFingerprint, longMemSource } from "../v3/source.ts";
import {
  assertFormalSpec,
  enabled,
  go,
  freezeFormal,
  validRef,
  formalDigest,
  type FormalSpec,
  type CredentialRef,
} from "./contract.ts";

export type FormalOptions = {
  /** Freshly recompute the plan, per-key list, source/runtime/material/scorer hashes and domain bindings. */
  current: () => FormalSpec;
  credential?: CredentialRef;
};

// Mirrors Secretary issue125/control.ts. The host retains private filenames, account
// fields and key bytes. Keep the private reference spelling for compatibility.
// The P4 identity projection never requires or hashes financial fields.
function authorize(ref: CredentialRef) {
  validRef(ref);
  const dir = ".local/test-credentials/";
  requireThat(
    execFileSync("git", ["-C", repository, "check-ignore", dir], {
      encoding: "utf8",
    }).trim() === dir,
    "FORMAL_CREDENTIAL_NOT_IGNORED",
  );
  const token = readCredential(ref.key).toString().trim();
  requireThat(/^\S+$/.test(token), "FORMAL_BAD_KEY");
  let raw;
  try {
    raw = JSON.parse(readCredential(ref.billing).toString());
  } catch {
    throw Error("FORMAL_BILLING_FILE");
  }
  return { token, auth: billingIdentity(ref, raw, sha(token)) };
}
export function billingIdentity(
  ref: CredentialRef,
  raw: Record<string, any>,
  keyHash: string,
) {
  validRef(ref);
  requireThat(/^[a-f0-9]{64}$/.test(keyHash), "FORMAL_KEY_DIGEST");
  requireThat(
    raw &&
      ["workspace", "account", "source", "at"].every(
        (k) =>
          typeof raw[k] === "string" &&
          raw[k].trim() &&
          raw[k].trim() !== "UNKNOWN",
      ) &&
      raw.sameHermesGo === true &&
      /(?:Z|[+-]\d\d:\d\d)$/.test(raw.at) &&
      Date.parse(raw.at) <= Date.now() &&
      raw.endpoint === go.endpoint &&
      raw.model === go.model,
    "FORMAL_ACCOUNT_UNCONFIRMED",
  );
  const account = [raw.workspace, raw.account];
  return {
    account: formalDigest(account),
    identity: formalDigest([...account, keyHash]),
    receipt: formalDigest([
      ...account,
      raw.model,
      raw.endpoint,
      raw.source,
      raw.at,
    ]),
    reference: formalDigest(ref),
    keyReference: sha(ref.key),
    at: raw.at as string,
  };
}
export function workIdentity(ref: CredentialRef) {
  return formalDigest(authorize(ref).auth);
}
export function refresh(
  options: FormalOptions,
  expected?: string,
  trace?: RetryTiming,
) {
  deploymentGuard(repository);
  const spec = options.current();
  // Validate route before touching credentials. A fixture cannot resolve a key.
  const live = timed(trace, "route", () => {
    assertFormalSpec(spec);
    const live = spec.route.kind === "go";
    enabled(spec);
    requireThat(live === !!options.credential, "FORMAL_CREDENTIAL_MODE");
    if (live) {
      requireThat(
        spec.plan.profile.workPolicy === "off-v1",
        "FORMAL_RETIRED_CAMPAIGN",
      );
      requireThat(
        spec.plan.opportunities.every(
          (o) => Date.now() < Date.parse(o.deadline),
        ),
        "FORMAL_EXPIRED",
      );
      requireThat(
        process.cwd() === repository &&
          (!process.env.PWD || process.env.PWD === repository) &&
          !Object.keys(process.env).some((k) =>
            /^(SECRETARY_|PG|GIT_|WP6_|DEEPSEEK_|OPENAI_|OPENCODE_|DATABASE_URL|NODE_TLS_REJECT_UNAUTHORIZED|NODE_EXTRA_CA_CERTS|SSL_CERT_|NODE_USE_ENV_PROXY)/.test(
              k,
            ),
          ),
        "FORMAL_UNCLEAN_ENV",
      );
    }
    return live;
  });
  if (live)
    timed(trace, "source", () =>
      requireThat(
        (spec.track === "longmem" || spec.track === "longmem-direct"
          ? longMemSource()
          : sourceFingerprint()
        ).sha256 === spec.plan.hashes.source,
        "FORMAL_CHECKOUT",
      ),
    );
  const access = live
    ? timed(trace, "identity", () => authorize(options.credential!))
    : undefined;
  const frozen = timed(trace, "freeze", () => {
    const value = freezeFormal(spec, access?.auth ?? null);
    requireThat(
      expected === undefined || value.freeze === expected,
      "FORMAL_FREEZE_DRIFT",
    );
    return value;
  });
  return { frozen, token: access?.token };
}
