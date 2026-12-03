export const secretaryWideContextSystem = "secretary-wide-context";
export const secretaryWideContextCondition = "secretary-wide-context-v1";
export const secretaryParkedWorldSystem = "secretary-wide-context-parked-world";
export const secretaryParkedWorldCondition = "secretary-wide-context-parked-world-v1";
export const isSecretaryCapacityCondition = (condition: unknown): condition is SecretaryCapacityCondition =>
  condition === secretaryWideContextCondition || condition === secretaryParkedWorldCondition;
export type SecretaryCapacityCondition = typeof secretaryWideContextCondition | typeof secretaryParkedWorldCondition;

export type SecretaryCapacityPolicy = {
  condition: SecretaryCapacityCondition;
  contextTokens: 65536;
  outputTokens: 4096;
};

export type SecretaryRoleLimits = {
  contextWindow: number;
  maxTokens: number;
};

export type SecretaryCapacityWitness = {
  condition: SecretaryCapacityCondition;
  roles: {
    main: SecretaryRoleLimits;
    task: SecretaryRoleLimits;
  };
};

export const secretaryWideContextPolicy = Object.freeze({
  condition: secretaryWideContextCondition,
  contextTokens: 65_536,
  outputTokens: 4096,
  roles: Object.freeze({
    main: Object.freeze({ contextWindow: 65_536, maxTokens: 4096 }),
    task: Object.freeze({ contextWindow: 65_536, maxTokens: 4096 }),
  }),
} as const);

const isObject = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === "object" && !Array.isArray(value);

const hasExactKeys = (value: unknown, keys: readonly string[]) =>
  isObject(value) &&
  Object.keys(value).length === keys.length &&
  keys.every((key) => Object.hasOwn(value, key));

export function secretaryCapacityPolicy(
  condition: unknown,
): SecretaryCapacityPolicy | undefined {
  if (condition === undefined) return undefined;
  if (!isSecretaryCapacityCondition(condition))
    throw Error("Unknown Secretary capacity condition");
  return {
    condition,
    contextTokens: secretaryWideContextPolicy.contextTokens,
    outputTokens: secretaryWideContextPolicy.outputTokens,
  };
}

export function assertSecretaryCapacityPolicy(
  policy: unknown,
): asserts policy is SecretaryCapacityPolicy {
  if (
    !hasExactKeys(policy, ["condition", "contextTokens", "outputTokens"]) ||
    !isSecretaryCapacityCondition((policy as any).condition) ||
    (policy as any).contextTokens !== secretaryWideContextPolicy.contextTokens ||
    (policy as any).outputTokens !== secretaryWideContextPolicy.outputTokens
  )
    throw Error("INVALID_SECRETARY_CAPACITY_POLICY");
}

export function checkCapacityWitness(
  witness: unknown,
  expected: SecretaryCapacityPolicy,
): asserts witness is SecretaryCapacityWitness {
  assertSecretaryCapacityPolicy(expected);
  if (
    !hasExactKeys(witness, ["condition", "roles"]) ||
    (witness as any).condition !== expected.condition ||
    !hasExactKeys((witness as any).roles, ["main", "task"])
  )
    throw Error("SECRETARY_CAPACITY_WITNESS_MISMATCH");
  for (const role of ["main", "task"] as const) {
    const limits = (witness as any).roles[role];
    if (
      !hasExactKeys(limits, ["contextWindow", "maxTokens"]) ||
      limits.contextWindow !== expected.contextTokens ||
      limits.maxTokens !== expected.outputTokens
    )
      throw Error("SECRETARY_CAPACITY_WITNESS_MISMATCH");
  }
}
