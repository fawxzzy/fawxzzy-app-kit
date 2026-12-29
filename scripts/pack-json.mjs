// `npm pack --json` prints the JSON array last, but lifecycle scripts (prepare/prepack) can write their own
// lines to stdout first on some npm versions. Parse from the line where the JSON array starts.
export function parsePackJson(stdout) {
  const start = stdout.search(/^\[\s*\r?\n\s*\{/m);
  if (start < 0) throw new Error(`npm pack --json produced no JSON array:\n${stdout}`);
  return JSON.parse(stdout.slice(start));
}
