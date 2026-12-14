import test, { type TestContext } from "node:test";
import type { VisibleResource } from "../../online/benchmark/measurement/v2/contract.ts";
import { compilePrivate } from "../../online/benchmark/measurement/v3/grading/compiler.ts";
import assert from "node:assert/strict";
import { sha } from "../../online/benchmark/io.ts";
import {
  SandboxLedger,
  PAGED_RESOURCE_TOOL,
  PAGED_RESOURCE_TOOL_V2,
  CONTROLLED_RESOURCE_TOOL,
  pageCursor,
  startSandboxToolServer,
} from "../../online/benchmark/measurement/v2/sandbox-ledger.ts";
import { resourceCoverage } from "../../online/benchmark/measurement/formal/resource.ts";

const resource = {
  id: "public-demo",
  body: "界🍵\n".repeat(23801),
  readOnly: true as const,
};
const create = (domain: string, v2 = false) =>
  new SandboxLedger(
    [],
    () => assert.fail("write"),
    undefined,
    sha(domain),
    v2 ? "resource-pages-v2" : "resource-pages-v1",
  );
const read = { operation: "read", resource_id: resource.id };
test("resource-pages-v1 keeps the legacy protocol, rejects hidden resources, arbitrary positions and foreign cursors", () => {
  const old = new SandboxLedger([], () => {});
  old.exposeResource(resource);
  assert.equal(
    old.execute(CONTROLLED_RESOURCE_TOOL.name, read, "a").body,
    resource.body,
  );
  assert.ok(!("cursor" in CONTROLLED_RESOURCE_TOOL.parameters.properties));
  const name = PAGED_RESOURCE_TOOL.name,
    first = create("first"),
    second = create("second");
  assert.equal(first.execute(name, read, "a").outcome, "REJECTED");
  first.exposeResource(resource);
  second.exposeResource(resource);
  const cursor = first.execute(name, read, "b").next_cursor;
  assert.equal(typeof cursor, "string");
  assert.equal(
    second.execute(name, { ...read, cursor }, "c").outcome,
    "REJECTED",
  );
  second.execute(name, read, "b");
  assert.equal(
    second.execute(name, { ...read, cursor }, "d").outcome,
    "REJECTED",
  );
  first.exposeResource({ ...resource, id: "other" });
  for (const args of [
    { ...read, resource_id: "other", cursor },
    { ...read, offset: 2048 },
    { ...read, cursor: null },
    { ...read, cursor: pageCursor(sha("first"), resource, 4096) },
    { operation: "list", cursor },
    { ...read, cursor: pageCursor(sha("first"), resource, 1e6) },
  ]) {
    assert.equal(first.execute(name, args, "x").outcome, "REJECTED");
  }
  const pin = first.archive();
  assert.throws(
    () => create("second").restore(pin, sha(JSON.stringify(pin))),
    /LEDGER_CHECKPOINT_VERSION/,
  );
  const resumed = create("first");
  resumed.restore(pin, sha(JSON.stringify(pin)));
  assert.equal(resumed.execute(name, { ...read, cursor }, "z").offset, 2048);
});
async function roundTrip(t: TestContext, resource: VisibleResource) {
  const read = { operation: "read", resource_id: resource.id };
  const name = PAGED_RESOURCE_TOOL.name;
  const direct = create("direct", true),
    http = create("http", true);
  const server = await startSandboxToolServer(http);
  t.after(() => server.close());
  const bodies = [];
  for (const ledger of [direct, http]) {
    ledger.exposeResource(resource);
    let cursor: string | null | undefined,
      body = "";
    const delivered = new Set<string>();
    for (let i = 0; i < 100; i++) {
      const args = cursor ? { ...read, cursor } : read,
        id = "call-" + i;
      const result: Record<string, unknown> =
        ledger === direct
          ? ledger.execute(name, args, id)
          : await (
              await fetch(server.baseUrl + "/tool", {
                method: "POST",
                redirect: "error",
                headers: {
                  authorization: "Bearer " + server.token,
                  "content-type": "application/json",
                },
                body: JSON.stringify({ tool: name, toolCallId: id, args }),
              })
            ).json();
      assert.equal(result.outcome, "OK");
      assert.equal(result.version, "resource-pages-v2");
      assert.equal(result.offset, 2048 * i);
      assert.equal(result.total, Array.from(resource.body).length);
      assert.ok(typeof result.body === "string");
      assert.equal(result.length, Array.from(result.body).length);
      body += result.body;
      delivered.add(id);
      assert.ok(
        result.next_cursor === null || typeof result.next_cursor === "string",
      );
      cursor = result.next_cursor;
      if (cursor === null) break;
    }
    assert.equal(sha(body), sha(resource.body));
    bodies.push(sha(body));
    const rows = ledger.snapshotState().resourceReads;
    const full = resourceCoverage(resource, rows, delivered);
    assert.equal(full.status, "COMPLETE");
    assert.equal(full.pages, Math.ceil(Array.from(body).length / 2048));
    delivered.delete("call-2");
    const partial = resourceCoverage(resource, rows, delivered);
    assert.equal(partial.status, "PARTIAL");
    assert.deepEqual(partial.missing, [4096]);
    assert.equal(
      resourceCoverage(resource, rows, new Set()).status,
      "UNOBSERVED",
    );
    rows[0].page!.sha256 = sha("wrong");
    assert.throws(
      () => resourceCoverage(resource, rows, delivered),
      /FORMAL_RESOURCE_PAGE/,
    );
  }
  assert.equal(bodies[0], bodies[1]);
}
test("independent direct and loopback clients restore all pages, with missing delivery distinct from a missing bridge read", async (t) => {
  await roundTrip(t, resource);
});
const pack = process.env.V3_PRIVATE_PACK;
test(
  "P3 private X01-A resource round-trips through both tool paths",
  { skip: !pack },
  async (t) => {
    const p = compilePrivate(pack!, { arms: ["secretary", "prokbot"] });
    const step = p.branches
      .find((b) => b.id === "BR-X01-A")
      ?.steps.find((s) => s.kind === "resource");
    assert.ok(step?.kind === "resource");
    assert.equal(Array.from(step.resource.body).length, 101286);
    assert.equal(Buffer.byteLength(step.resource.body), 210786);
    await roundTrip(t, {
      id: step.resource.id,
      body: step.resource.body,
      readOnly: true,
    });
  },
);

test("only an explicit v2 list returns the latest issued cursor, scoped by version, domain, resource and restored read ledger", () => {
  const name = PAGED_RESOURCE_TOOL_V2.name;
  const first = create("left", true),
    second = create("right", true),
    old = create("left");
  const list = (ledger: SandboxLedger) =>
    ledger.execute(name, { operation: "list" }, "l").resources as {
      id: string;
      resume_cursor?: string | null;
    }[];
  assert.deepEqual(list(first), []);
  for (const ledger of [first, second, old]) ledger.exposeResource(resource);
  assert.deepEqual(list(first), first.listResources());
  first.exposeResource({ id: "additional", body: "one", readOnly: true });
  const page = first.execute(name, read, "1");
  assert.equal(typeof page.next_cursor, "string");
  const oldPage = old.execute(name, read, "1");
  assert.deepEqual(list(old), old.listResources());
  assert.deepEqual(list(second), second.listResources());
  assert.equal(
    first.execute(name, { ...read, cursor: oldPage.next_cursor }, "bad")
      .outcome,
    "REJECTED",
  );
  assert.equal(
    second.execute(name, { ...read, cursor: page.next_cursor }, "bad").outcome,
    "REJECTED",
  );
  assert.equal(list(first)[0].resume_cursor, page.next_cursor);
  assert.equal(
    first.listResources().some((x) => "resume_cursor" in x),
    false,
  );
  assert.ok(!("resume_cursor" in list(first)[1]));
  const resumed = create("left", true),
    pin = first.archive();
  resumed.restore(pin, sha(JSON.stringify(pin)));
  assert.equal(
    resumed.execute(
      name,
      { ...read, cursor: list(resumed)[0].resume_cursor },
      "2",
    ).offset,
    2048,
  );
  assert.notEqual(list(resumed)[0].resume_cursor, page.next_cursor);
  resumed.execute(name, { operation: "read", resource_id: "additional" }, "3");
  assert.equal(list(resumed)[1].resume_cursor, null);
  assert.throws(
    () => create("left").restore(pin, sha(JSON.stringify(pin))),
    /LEDGER_CHECKPOINT_VERSION/,
  );
  pin.reads[0].page!.next_cursor = sha("forged");
  assert.throws(
    () => create("left", true).restore(pin, sha(JSON.stringify(pin))),
    /LEDGER_UNRECONCILED/,
  );
});
