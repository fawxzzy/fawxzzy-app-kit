// Packs the tarball exactly as a consumer would receive it, installs it into a throwaway project and
// proves every subpath: Node ESM import, runtime export names, CSS resolution, a closed exports map and
// TypeScript (NodeNext) type resolution of the shipped .d.ts files.
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parsePackJson } from "./pack-json.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const pkg = JSON.parse(readFileSync(path.join(root, "package.json"), "utf8"));
const isWindows = process.platform === "win32";

const quote = (value) => (isWindows ? `"${value}"` : value);

function run(command, args, cwd) {
  const result = spawnSync(command, args, { cwd, encoding: "utf8", shell: isWindows && command === "npm" });
  if (result.status !== 0) {
    console.error(`[consumer-smoke] failed: ${command} ${args.join(" ")}\n${result.stdout ?? ""}\n${result.stderr ?? ""}`);
    process.exit(result.status ?? 1);
  }
  return result.stdout;
}

const work = mkdtempSync(path.join(os.tmpdir(), "app-kit-consumer-"));
try {
  const packDir = path.join(work, "pack");
  const consumer = path.join(work, "consumer");
  mkdirSync(packDir);
  mkdirSync(consumer);

  const packed = parsePackJson(run("npm", ["pack", "--json", "--ignore-scripts", "--pack-destination", quote(packDir)], root));
  const tarball = path.join(packDir, packed[0].filename);

  writeFileSync(path.join(consumer, "package.json"), JSON.stringify({ name: "consumer", private: true, type: "module" }));
  run("npm", ["install", quote(tarball), "--ignore-scripts", "--no-audit", "--no-fund"], consumer);

  const expected = {
    auth: ["createAccountClient", "normalizeReturnPath", "DEFAULT_PORTAL_ORIGIN", "challengeFromVerifier", "createPkcePair", "base64UrlEncode", "AccountAuthError"],
    theme: ["applyTheme", "getStoredTheme", "initTheme", "resolveTheme", "isThemeMode", "DEFAULT_THEME_STORAGE_KEY", "applyDesign", "isDesignName", "DESIGN_NAMES", "DESIGN_ATTRIBUTE", "STRUCTURAL_TOKENS"],
    layout: ["initLayout", "isStandaloneDisplay", "holdScrollLock"],
    menu: ["createAppMenu", "MENU_ITEM_SELECTOR", "MENU_GAP_PX", "MENU_EDGE_PX"],
    install: ["createInstallController", "detectPlatform", "isStandalone", "isIosInAppBrowser", "DEFAULT_INSTALL_STORAGE_KEY"],
    push: ["getPushSupport", "isPushSupported", "urlBase64ToUint8Array", "subscribe", "unsubscribe", "PushError"],
  };

  const importCheck = `
import { readFileSync } from "node:fs";
const expected = ${JSON.stringify(expected)};
const problems = [];
for (const [subpath, names] of Object.entries(expected)) {
  const mod = await import("${pkg.name}/" + subpath);
  for (const name of names) {
    if (mod[name] === undefined) problems.push(subpath + " is missing export " + name);
  }
}
for (const [specifier, marker] of [["${pkg.name}/theme/tokens.css", "--fx-canvas"], ["${pkg.name}/layout/layout.css", ".fx-dock"], ["${pkg.name}/menu/menu.css", ".fx-menu-panel"], ["${pkg.name}/fonts/fonts.css", "Geist-Variable.woff2"], ...(await import("${pkg.name}/theme")).DESIGN_NAMES.map((name) => ["${pkg.name}/themes/" + name + ".css", 'data-fx-design="' + name + '"'])]) {
  const file = new URL(import.meta.resolve(specifier));
  if (!readFileSync(file, "utf8").includes(marker)) problems.push(specifier + " does not contain " + marker);
}
const manifest = JSON.parse(readFileSync(new URL(import.meta.resolve("${pkg.name}/package.json")), "utf8"));
if (manifest.version !== "${pkg.version}") problems.push("installed version " + manifest.version);
for (const hidden of ["${pkg.name}/dist/auth/client.js", "${pkg.name}/src/auth/client.ts"]) {
  try {
    await import(hidden);
    problems.push(hidden + " must not be importable");
  } catch (error) {
    if (error?.code !== "ERR_PACKAGE_PATH_NOT_EXPORTED" && error?.code !== "ERR_MODULE_NOT_FOUND") problems.push(hidden + ": " + error);
  }
}
if (problems.length > 0) {
  console.error(problems.join("\\n"));
  process.exit(1);
}
`;
  writeFileSync(path.join(consumer, "check.mjs"), importCheck);
  run(process.execPath, ["check.mjs"], consumer);

  const typeCheck = Object.entries(expected)
    .map(([subpath, names]) => `import * as ${subpath}_ns from "${pkg.name}/${subpath}";\nvoid [${names.map((name) => `${subpath}_ns.${name}`).join(", ")}];`)
    .join("\n");
  writeFileSync(path.join(consumer, "check.ts"), `${typeCheck}\nexport {};\n`);
  writeFileSync(
    path.join(consumer, "tsconfig.json"),
    JSON.stringify({
      compilerOptions: { module: "NodeNext", moduleResolution: "NodeNext", target: "ES2022", lib: ["ES2022", "DOM"], strict: true, noEmit: true, skipLibCheck: false },
      include: ["check.ts"],
    }),
  );
  run(process.execPath, [path.join(root, "node_modules", "typescript", "bin", "tsc"), "-p", "tsconfig.json"], consumer);

  console.log(`[consumer-smoke] ok: ${pkg.name}@${pkg.version} tarball installed; ${Object.keys(expected).length} subpaths import, resolve css and type-check`);
} finally {
  rmSync(work, { recursive: true, force: true });
}
