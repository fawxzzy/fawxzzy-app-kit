import { describe, expect, it } from "vitest";
import { parsePackJson } from "../scripts/pack-json.mjs";

describe("parsePackJson", () => {
  const json = JSON.stringify([{ filename: "kit-0.1.0.tgz", files: [{ path: "dist/auth/index.js" }] }], null, 2);

  it("parses clean npm pack output", () => {
    expect(parsePackJson(`${json}\n`)).toEqual([{ filename: "kit-0.1.0.tgz", files: [{ path: "dist/auth/index.js" }] }]);
  });

  it("skips lifecycle script lines printed before the JSON, including ones that start with a bracket", () => {
    const noisy = `> kit@0.1.0 prepare\n> node scripts/build.mjs\n\n[build] tsc done, copied 2 css file(s) to dist/\n${json}\n`;
    expect(parsePackJson(noisy)[0]).toMatchObject({ filename: "kit-0.1.0.tgz" });
  });

  it("throws a readable error when there is no JSON", () => {
    expect(() => parsePackJson("nothing here")).toThrow(/no JSON array/);
  });
});
