import type { FormalWire } from "../formal/transport.ts";
type Charge = { value: number | null; reported: number };
function sum(values: (number | null)[]): Charge {
  const reported = values.filter((v): v is number => v !== null);
  return {
    value: reported.length ? reported.reduce((a, b) => a + b, 0) : null,
    reported: reported.length,
  };
}
function money(value: unknown) {
  const n =
    typeof value === "string" && /^\d+(\.\d+)?$/.test(value)
      ? Number(value)
      : value;
  return typeof n === "number" && Number.isFinite(n) && n >= 0 ? n : null;
}
// These are different observations. No balance lookup and no implicit price table.
export function charges(wires: Pick<FormalWire, "usage">[]) {
  const debit = sum(wires.map((w) => money(w.usage?.cost)));
  const list = sum(
    wires.map((w) =>
      money((w.usage?.opencode as { list_cost?: unknown })?.list_cost),
    ),
  );
  return { debit, list };
}
export function aggregateCharges(costs: ReturnType<typeof charges>[]) {
  const join = (key: "debit" | "list") => ({
    value: sum(costs.map((c) => c[key].value)).value,
    reported: costs.reduce((n, c) => n + c[key].reported, 0),
  });
  return { debit: join("debit"), list: join("list") };
}
