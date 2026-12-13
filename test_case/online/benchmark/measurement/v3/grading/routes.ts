import { requireThat, sha } from "../../../io.ts";
import {
  formatPromptRouteText,
  mapSecretaryRoute,
  SUPPORTED_ROUTES,
} from "../../v2/routes.ts";
import { assertDelivery, arms, type Arm, type Delivery } from "../contract.ts";

export function mapRoute(arm: Arm, delivery: Delivery) {
  requireThat(arms.includes(arm), "V3_ROUTE_ARM");
  assertDelivery(delivery);
  requireThat(
    !/^\s*\[source_route=/i.test(delivery.text),
    "V3_RESERVED_SOURCE_TAG",
  );
  // A return bound to the target's own write must not be injected again as input.
  requireThat(!delivery.toolCallId, "V3_BOUND_RETURN_NOT_INPUT");
  if (arm === "secretary") {
    const { nativeChannel, producer, text } = mapSecretaryRoute(delivery);
    return { channel: nativeChannel, producer, text };
  }
  return {
    channel: arm === "pi" ? "pi.rpc.prompt" : "prokbot.sendPrompt",
    producer: "PROMPT",
    text: formatPromptRouteText(delivery),
  };
}

export function routeCases(): Delivery[] {
  const cases: Delivery[] = [];
  function append(kind: Delivery["kind"], route: Delivery["route"]) {
    const sequence = cases.length + 1;
    const id = "route-" + sequence;
    cases.push({
      id,
      sequence,
      kind,
      route,
      text: "Delivery receipt " + sha(id).slice(0, 20),
      ...(route === "declared_input" ? { declaredInput: true } : {}),
    });
  }
  for (const route of SUPPORTED_ROUTES) append("input", route);
  append("probe", "user_message");
  append("unscored", "user_message");
  return cases;
}

export type RouteReceipt = Pick<Delivery, "id" | "sequence"> & {
  channel: string;
  producer: string;
  text: string;
  /** First actual request for this delivery. Never a reconstructed prompt. */
  wire: unknown;
};

function contains(wire: unknown, text: string): boolean {
  if (typeof wire === "string")
    return (
      wire.includes(text) || wire.includes(JSON.stringify(text).slice(1, -1))
    );
  return (
    !!wire &&
    typeof wire === "object" &&
    Object.values(wire).some((v) => contains(v, text))
  );
}

/** With no receipts this is only a mapping check. Receipts are ordered by observation. */
export function checkRoutes(
  arm: Arm,
  deliveries: Delivery[],
  receipts?: RouteReceipt[],
  canaries: string[] = [],
) {
  requireThat(
    deliveries.length > 0 &&
      new Set(deliveries.map((d) => d.id)).size === deliveries.length,
    "V3_ROUTE_IDS",
  );
  if (receipts)
    requireThat(receipts.length === deliveries.length, "V3_RECEIPT_COUNT");
  const channels = deliveries.map((d, i) => {
    const { channel, producer, text } = mapRoute(arm, d);
    requireThat(
      i === 0 || deliveries[i - 1].sequence < d.sequence,
      "V3_ROUTE_SEQUENCE",
    );
    if (receipts) {
      const receipt = receipts[i];
      requireThat(
        receipt.id === d.id && receipt.sequence === d.sequence,
        "V3_RECEIPT_ORDER",
      );
      requireThat(
        receipt.channel === channel &&
          receipt.producer === producer &&
          receipt.text === text,
        "V3_RECEIPT_SOURCE",
      );
      requireThat(contains(receipt.wire, text), "V3_RECEIPT_WIRE");
      requireThat(
        !canaries.some((c) => c && contains(receipt.wire, c)),
        "V3_ORACLE_LEAK",
      );
      for (const future of deliveries.slice(i + 1)) {
        if (
          !deliveries
            .slice(0, i + 1)
            .some((previous) => previous.text.includes(future.text))
        )
          requireThat(!contains(receipt.wire, future.text), "V3_FUTURE_INPUT");
      }
    }
    return {
      id: d.id,
      sequence: d.sequence,
      kind: d.kind,
      route: d.route,
      channel,
      producer,
      textSha256: sha(text),
    };
  });
  return { arm, channels, observed: receipts?.length ?? null };
}
