// The legacy evaluator imports the component reader and therefore the old
// Secretary gitlink. Keep it in a dedicated offline grader subprocess.
import { readFileSync } from "node:fs";
import {
  publicControls,
  publicPrompt,
  publicTemplates,
} from "../../../public-grading.ts";
import { publicRetrievalMetrics } from "../../../public-score.ts";
import { sha } from "../../../io.ts";

const { source, input, gold, response, retrieval } = JSON.parse(
  readFileSync(0, "utf8"),
);
const templates = publicTemplates(Buffer.from(source, "base64"));
const { controls, expected } = publicControls(templates);
const prompt = publicPrompt(
  templates,
  gold.question_type,
  gold.question,
  gold.answer,
  response,
  gold.question_id.includes("_abs"),
);
process.stdout.write(
  JSON.stringify({
    templatesSha256: sha(JSON.stringify(templates)),
    controls,
    expected,
    prompt,
    retrieval:
      retrieval === null
        ? null
        : publicRetrievalMetrics(input, gold, retrieval),
  }),
);
