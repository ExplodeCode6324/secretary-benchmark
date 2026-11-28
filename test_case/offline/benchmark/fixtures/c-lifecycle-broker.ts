import { deepSeekGateway } from "../../../online/benchmark/operator/deepseek.ts";
import { load } from "../../../online/benchmark/operator/files.ts";

const [root, config] = process.argv.slice(2);
const gate = await deepSeekGateway(
  root,
  load(config),
  new AbortController().signal,
);
process.on("message", async (command: { begin: number } | { end: number }) => {
  if ("begin" in command) gate.begin(command.begin, []);
  else await gate.end(command.end);
  process.send!("ok");
});
process.send!(gate.roles.main);
