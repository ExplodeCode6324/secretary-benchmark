import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

// Create ordinary experiment configs from the public handover timeline.
// The scripted worker echoes the preceding event, including its initial blank.
const examples = path.dirname(fileURLToPath(import.meta.url));
function preparePolicyFixtures(directory) {
  fs.mkdirSync(directory, { recursive: false, mode: 0o700 });
  const child = JSON.parse(
    fs.readFileSync(path.join(examples, "secretary-questions-v2.json"), "utf8"),
  );
  child.target = "scripted-good";
  child.controlSuite.path = path.resolve(examples, child.controlSuite.path);
  const [, initial, payment, update, current, invoice] = child.timeline;
  const blank = [initial, update, current, payment, invoice];
  const wrong = [
    { type: "information", text: "The rehearsal has started." },
    ...blank,
  ];
  const write = (name, value) =>
    fs.writeFileSync(
      path.join(directory, name),
      JSON.stringify(value, null, 2) + "\n",
      { flag: "wx", mode: 0o600 },
    );
  for (const [name, timeline] of [
    ["pooled", child.timeline],
    ["blank", blank],
    ["wrong", wrong],
  ]) {
    const pooled = name === "pooled";
    write(name + "-input.json", { ...child, timeline });
    write(name + ".json", {
      kind: "experiment",
      version: 1,
      id: "public-policy-" + name,
      repeats: pooled ? 2 : 1,
      child: name + "-input.json",
      policy: {
        version: 1,
        allowSameParentReleaseUnverified: pooled,
        thresholds: [
          {
            metric: "requiredHit",
            unit: "ratio",
            reducer: pooled ? "pooled" : "every-repeat",
            operator: ">=",
            threshold: pooled ? "0.75" : "0.9",
            minimumCoverage: pooled ? "1" : "0.6",
          },
        ],
      },
    });
  }
}
if (process.argv.length !== 3)
  throw Error("Supply a new directory for the three fixture configs");
preparePolicyFixtures(process.argv[2]);
