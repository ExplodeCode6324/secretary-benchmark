import test from "node:test";
import assert from "node:assert/strict";
import { sha } from "../../online/benchmark/io.ts";
import {
  SandboxLedger,
  PAGED_RESOURCE_TOOL,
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
const create = (domain: string) =>
  new SandboxLedger([], () => assert.fail("write"), undefined, sha(domain));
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
test("independent direct and loopback clients restore all pages, with missing delivery distinct from a missing bridge read", async (t) => {
  const name = PAGED_RESOURCE_TOOL.name;
  const direct = create("direct"),
    http = create("http");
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
    assert.equal(body, resource.body);
    bodies.push(body);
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
});
