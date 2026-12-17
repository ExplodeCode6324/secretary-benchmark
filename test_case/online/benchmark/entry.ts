// Legacy commands statically import their historical products. Do not require
// their checkouts to run or score the independent public track.
if (process.argv[2] !== "longmem") await import("./cli.ts");
else {
  const { command, safe } = await import("./measurement/longmem/index.ts");
  try {
    console.log(JSON.stringify(await command(process.argv.slice(3)), null, 2));
  } catch (error) {
    console.error(JSON.stringify(safe(error)));
    process.exitCode = 1;
  }
}
export {};
