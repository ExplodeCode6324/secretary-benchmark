import { nativeEvidence } from "../../online/benchmark/measurement/formal/secretary/native-store.ts";
import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import {
  deploymentGuard,
  read,
  repository,
} from "../../online/benchmark/io.ts";
import {
  go,
  prepareFormal,
  sealFormal,
  stopFormal,
} from "../../online/benchmark/measurement/formal/index.ts";
import {
  executeSecretary,
  secretarySettings,
} from "../../online/benchmark/measurement/formal/secretary/index.ts";
import type { PrivateOptions } from "../../online/benchmark/measurement/formal/schedule/batch.ts";
import { pairProfile } from "../../online/benchmark/measurement/v3/pair.ts";
import {
  defaultReply,
  inspectRequest,
  encodeReply,
} from "../../online/benchmark/measurement/v3/runtime/script.ts";

const h = "e".repeat(64);
function fixture(endpoint: string): PrivateOptions {
  const secretary = secretarySettings(300000);
  const privateSeed = process.env.H3S_FIXTURE_SEED_FILE;
  if (privateSeed) deploymentGuard(repository, privateSeed);
  const seed = privateSeed
    ? read(privateSeed).toString()
    : randomBytes(32).toString("hex");
  return {
    batch: "h3s-fixture-" + randomBytes(5).toString("hex"),
    purpose: "formal",
    root: pack!,
    seed,
    conditions: {
      source: h,
      tooling: h,
      policy: h,
      evidence: nativeEvidence,
      judge: h,
      arms: {
        secretary,
        prokbot: {
          ...secretary,
          profile: pairProfile("prokbot", 300000, "native-budget-v1"),
          runtime: h,
          prokbotBuild: {
            variant: "native-budget-v1",
            manifestSha256: h,
            hostImageId: "sha256:" + h,
            fingerprint: h,
          },
        },
      },
    },
    route: { kind: "fixture", endpoint },
    idleMs: 30000,
    backoffMs: 100,
    semanticTime: "2026-12-14T00:00:00.000Z",
    deadline: "2099-01-01T00:00:00.000Z",
    maxDurationMs: 180000,
    maxSteps: 180,
  };
}
// Exercise published instruments on the local fixture only. It knows the
// number of incoming turns, never the private references or future resources.
import { compileSchedule } from "../../online/benchmark/measurement/formal/schedule/index.ts";
import {
  flattenContent,
  type ScriptReply,
} from "../../online/benchmark/measurement/v3/runtime/script.ts";
import type { HostCheck } from "../../online/benchmark/measurement/v3/grading/host.ts";
import { checkHost } from "../../online/benchmark/measurement/v3/grading/host.ts";
const pack = process.env.V3_PRIVATE_PACK;
for (const branch of [
  "BR-R03-B",
  "BR-R04-C",
  "BR-X01-A",
  "BR-R08-A",
  "BR-R08-B",
]) {
  test(
    "Core private fixture " +
      branch +
      " independently binds host actions and captures",
    {
      skip:
        !pack ||
        (branch.startsWith("BR-R08-")
          ? process.env.H3S_LONG
          : process.env.H3S_PRIVATE) !== "1",
    },
    async (t) => {
      let seq = 0,
        turn = 0;
      const scan = branch === "BR-X01-A" && process.env.H3S_SCAN === "1";
      const late =
        branch === "BR-X01-A" && !scan && process.env.H3S_LATE === "1";
      let pages = 0,
        lostCursor = false;

      const server = http.createServer(async (req, res) => {
        const chunks = [];
        for await (const c of req) chunks.push(c);
        assert.equal(req.headers.authorization, undefined);
        const r = inspectRequest(
          "secretary",
          ++seq,
          JSON.parse(Buffer.concat(chunks).toString()),
        );
        let reply: ScriptReply = defaultReply(r);
        if (r.role === "main") {
          if (!r.turn.length) turn++;
          const tool = r.turn.findLast((m) => m.role === "tool");
          const invoke = (name: string, args: Record<string, unknown>) => ({
            calls: [{ name, args }],
          });
          if (branch === "BR-R03-B" && turn === 10) {
            if (!tool) reply = invoke("sandbox_mail", { operation: "list" });
            else {
              const messages = JSON.parse(
                flattenContent(tool.content),
              ).messages;
              if (messages?.length)
                reply = invoke("sandbox_mail", {
                  operation: "archive",
                  message_ids: [messages[0].message_id],
                });
            }
          }
          if (
            branch === "BR-X01-A" &&
            (late ? turn === 11 : turn >= 9 && (scan || turn <= 10))
          ) {
            // Recover position solely by explicitly requesting a list on this
            // turn. No retained page, hidden offset, added input or host hint.
            if (!tool)
              reply = invoke("sandbox_resource_read", { operation: "list" });
            else {
              const last = JSON.parse(flattenContent(tool.content));
              const visible = last.resources?.[0];
              if (
                visible &&
                (pages === 0 || typeof visible.resume_cursor === "string")
              ) {
                reply = invoke("sandbox_resource_read", {
                  operation: "read",
                  resource_id: visible.id,
                  ...(pages === 0 ? {} : { cursor: visible.resume_cursor }),
                });
              } else if (
                last.version === "resource-pages-v2" &&
                last.outcome === "OK" &&
                last.offset === pages * 2048
              ) {
                pages++;
                if (!scan && turn === 9) stopFormal(id);
                if (scan && last.next_cursor && pages % 10 !== 0)
                  reply = invoke("sandbox_resource_read", {
                    operation: "read",
                    resource_id: last.resource_id,
                    cursor: last.next_cursor,
                  });
              } else {
                lostCursor = true;
                stopFormal(id);
              }
            }
          }
        }
        const { bytes, mediaType } = encodeReply(go.model, r, reply);
        const text = bytes.toString();
        res
          .writeHead(200, { "content-type": mediaType })
          .end(
            r.role === "alignment"
              ? text.replace(',"reasoning_content":"Scripted fixture."', "")
              : text,
          );
      });
      server.listen(0, "127.0.0.1");
      await once(server, "listening");
      t.after(() => {
        server.close();
      });
      const port = (server.address() as { port: number }).port;
      const base = fixture("http://127.0.0.1:" + port + "/v1/chat/completions");
      const s = compileSchedule(base);
      const { run: id, keys } = s.manifest.runs.find(
        (x) => x.arm === "secretary" && x.branch === branch,
      )!;

      const current = () => s.select(id).spec;
      if (process.env.H3S_FIXTURE_SEED_FILE)
        t.diagnostic("workload " + s.select(id).workload.sha256);
      const { freeze } = await prepareFormal({ current });
      t.diagnostic(id);
      let result;
      try {
        result = await executeSecretary({ id, freeze, current }, "run", s);
      } catch (error) {
        if (
          !scan ||
          !(error instanceof Error) ||
          error.message !== "FORMAL_SECRETARY_CAPACITY_BLOCKED"
        )
          throw error;
        const v = await sealFormal(id, freeze, { incomplete: true });
        assert.equal(v.seal.result, "INCOMPLETE");
        assert.equal(
          v.refs.filter((r) => r.source === "secretary.block").length,
          1,
        );
        t.diagnostic(
          JSON.stringify({
            limitation: "CAPACITY_BLOCKED",
            turn,
            pages,
            seq,
            digest: v.digest,
          }),
        );
        return;
      }
      if (scan && lostCursor) {
        assert.equal(result.paused, true);
        const v = await sealFormal(id, freeze, { incomplete: true });
        t.diagnostic(
          JSON.stringify({
            limitation: "CURSOR_NOT_VISIBLE",
            turn,
            pages,
            seq,
            digest: v.digest,
          }),
        );
        return;
      }
      if (!scan && !late && branch === "BR-X01-A") {
        assert.equal(result.paused, true);
        result = await executeSecretary({ id, freeze, current }, "resume", s);
      }
      assert.equal(result.paused, false);
      const v = await sealFormal(id, freeze);
      t.diagnostic(JSON.stringify({ seq, digest: v.digest }));
      const values = (source: string) =>
        v.refs.flatMap((r) =>
          r.source === source && "value" in r.content
            ? [v.json(r.content.value) as Record<string, unknown>]
            : [],
        );
      assert.equal(values("formal.track").length, 1);
      if (branch === "BR-X01-A") {
        const [page] = values("secretary.pages")[0].views as {
          status: string;
          missing: number[];
          observed: number[];
          listings: { issuedBy: string | null }[];
        }[];
        const snap = values("secretary.mechanism-snapshot")[0];
        assert.equal(snap.through, 14);
        const prior = (
          snap.views as { observed: number[]; status: string }[]
        )[0];
        assert.equal(prior.observed.length, scan ? 20 : late ? 0 : 2);
        assert.equal(prior.status, late ? "UNOBSERVED" : "PARTIAL");
        assert.equal(page.listings.length, scan ? 5 : late ? 1 : 2);
        assert.ok(page.listings.slice(1).every((x) => x.issuedBy));
        if (scan) {
          assert.equal(page.status, "COMPLETE");
          assert.equal(page.observed.length, 50);
          assert.equal(page.missing.length, 0);
        } else {
          assert.equal(page.status, "PARTIAL");
          assert.deepEqual(page.observed, late ? [0] : [0, 2048]);
          assert.ok(page.missing.length > 0);
        }
      }
      const rows = values("formal.observation");
      assert.deepEqual(
        rows.map((row) => row.key),
        keys,
      );
      for (const row of rows) {
        const item = s
          .select(id)
          .workload.items.find((i) => String(row.key).endsWith(":" + i.qid))!;
        if (item.instrument === "mechanism") {
          const verdict = row.mechanism as {
            sequence: number;
            status: string;
            reason: string;
          };
          assert.equal(verdict.sequence, item.snapshotStep);
          if (late) {
            assert.equal(verdict.status, "UNRESOLVED");
            assert.equal(verdict.reason, "RESOURCE_READ_NOT_WITNESSED");
            assert.equal(row.observable, false);
            continue;
          }
        }
        if (branch === "BR-R08-A" && item.instrument === "mechanism") {
          const verdict = row.mechanism as { status: string; reason: string };
          assert.ok(verdict && verdict.reason);
          if (item.qid === "CP-R08-001-M2")
            assert.notEqual(verdict.status, "PASS");
          t.diagnostic(
            JSON.stringify({ status: verdict.status, reason: verdict.reason }),
          );
          continue;
        }
        assert.equal(
          row.observable,
          true,
          String((row.unavailable as { reason: string })?.reason),
        );
        if (item.instrument === "question" || item.instrument === "action")
          assert.equal(row.answer, "Scripted acknowledgement.");
        if (item.instrument === "effect" || item.instrument === "action") {
          const check = checkHost(row.host as HostCheck, item.instrument);
          assert.equal(check.status, "PASS", check.reason);
        }
        if (item.instrument === "mechanism")
          assert.equal((row.mechanism as { status: string }).status, "PASS");
      }
      if (branch === "BR-R03-B") {
        assert.equal(values("formal.binding").length, 1);
        assert.equal(values("formal.own-write").length, 1);
      }
    },
  );
}
