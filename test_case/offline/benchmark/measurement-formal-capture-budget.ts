/** Real pinned Core reads for synthetic fixtures only. Keep the synchronous
 * calculation free of inherited policy, product startup and stream calls. */
import { getModel } from "@earendil-works/pi-ai/compat";
import {
  budgetConfig,
  requestBudget,
  summaryOutputBudget,
} from "../../../sut/secretary-v3/src/pi_secretary/src/budget.ts";
import { roleModel } from "../../../sut/secretary-v3/src/pi_secretary/src/model.ts";
import { secretaryBudgetEnv } from "../../online/benchmark/measurement/v3/config.ts";
import type { Profile } from "../../online/benchmark/measurement/v3/contract.ts";
import type { Readback } from "../../online/benchmark/measurement/v3/secretary/budget.ts";

export function mappedModel(baseUrl: string) {
  const model = structuredClone(getModel("opencode-go", "deepseek-v4.1-flash"));
  return {
    ...model,
    baseUrl,
    thinkingLevelMap: { ...model.thinkingLevelMap, off: "none" },
  };
}
export function captureReadback(profile: Profile, baseUrl: string): Readback[] {
  const original = process.env;
  process.env = {
    BENCHMARK_DISABLE_TARGET: "1",
    BENCHMARK_DISABLE_JUDGE: "1",
    ...secretaryBudgetEnv(profile),
  };
  try {
    const main = roleModel(mappedModel(baseUrl), "offline", "main");
    const task = roleModel(mappedModel(baseUrl), "offline", "task");
    return profile.roles.map(({ role }) => {
      if (role === "helper") throw Error("UNEXPECTED_ROLE");
      const { model } = role === "task" ? task : main;
      return {
        role,
        provider: model.provider,
        model: model.id,
        config: budgetConfig(role),
        empty: requestBudget(model, [], { role }),
        ...(role === "summary" || role === "alignment"
          ? {
              summary: [
                summaryOutputBudget(model, 1, role),
                summaryOutputBudget(model, 2, role),
              ],
            }
          : {}),
      };
    });
  } finally {
    process.env = original;
  }
}
