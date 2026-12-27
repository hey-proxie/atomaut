/** HEY-487: the installed preload in a real Node and a real Chromium, over the variables a session is given. */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, rmSync, statfsSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { memoryEnvironment } from "./environment.ts";
import { installPreload } from "./place.ts";
import type { SuiteRunRead } from "./preload.types.ts";

const ROOT = fileURLToPath(new URL("../../../", import.meta.url));

/** Where this host's memory is, when the preload would use it: a tmpfs with room, on a machine with 4 GB available. */
const hasShortRoom = !existsSync("/dev/shm") || statfsSync("/dev/shm").bavail / statfsSync("/dev/shm").blocks < 0.3;
const skip = hasShortRoom ? "no /dev/shm with room here" : false;

/** A session's folders and environment: its `TMPDIR` on the drive, its memory folder under `/dev/shm`, and the preload installed from a state directory with a space in its name. */
function session() {
  const temporary = temporaryDirectory("memory-preload-");
  const base = temporaryDirectory("atomaut-test-", "/dev/shm");
  after(() => rmSync(base, { recursive: true, force: true }));
  const folder = join(base, "run-t-HEY-1");
  mkdirSync(folder);
  const preload = installPreload(join(temporaryDirectory("memory preload state-")));
  const environment = { PATH: process.env.PATH ?? "", HOME: process.env.HOME ?? "", TMPDIR: temporary, PLAYWRIGHT_BROWSERS_PATH: process.env.PLAYWRIGHT_BROWSERS_PATH ?? join(process.env.HOME ?? "", ".cache/ms-playwright"),
    ...memoryEnvironment({ place: { base, preload }, name: "run-t-HEY-1", temporaryDirectory: temporary, nodeOptions: undefined }) };
  const run = (script: string) => {
    const file = join(temporaryDirectory("memory-preload-script-"), "script.mjs");
    writeFileSync(file, script);
    return spawnSync(process.execPath, [file], { cwd: ROOT, env: environment, encoding: "utf8", timeout: 60_000 });
  };
  return { temporary, folder, environment, run };
}

test("HEY-487: require and import both see the moved mkdtemp, in its three forms", { skip }, () => {
  const { folder, temporary, run } = session();
  const ran = run(`
    import { mkdtempSync, mkdtemp } from "node:fs";
    import { mkdtemp as promised } from "node:fs/promises";
    import { createRequire } from "node:module";
    import { tmpdir } from "node:os";
    import { join } from "node:path";
    const fs = createRequire(${JSON.stringify(join(ROOT, "package.json"))})("fs");
    const prefix = join(tmpdir(), "playwright_chromiumdev_profile-");
    console.log(mkdtempSync(prefix));
    console.log(await promised(prefix));
    console.log(await fs.promises.mkdtemp(prefix));
    console.log(await new Promise((resolve) => mkdtemp(prefix, (error, made) => resolve(made))));
    console.log(mkdtempSync(join(tmpdir(), "kept-")));
  `);
  assert.equal(ran.status, 0, ran.stderr);
  const made = ran.stdout.trim().split("\n");
  assert.deepEqual(made.map((path) => dirname(path)), [folder, folder, folder, folder, temporary], ran.stderr);
});

/** Chromium may not be installed where the suite runs. */
const chromiumSkip = async (): Promise<string | false> => {
  const { chromium } = await import("playwright-core");
  return skip || (existsSync(chromium.executablePath()) ? false : "Chromium is not installed here");
};

test("HEY-487: a Chromium opened through playwright-core keeps its profile in the memory folder, and leaves nothing", { skip: await chromiumSkip() }, () => {
  const { folder, run } = session();
  const ran = run(`
    import { createRequire } from "node:module";
    import { readdirSync, readFileSync } from "node:fs";
    const { chromium } = createRequire(${JSON.stringify(join(ROOT, "package.json"))})("playwright-core");
    const browser = await chromium.launch();
    const lines = readdirSync("/proc").filter((pid) => /^[0-9]+$/.test(pid)).map((pid) => { try { return readFileSync("/proc/" + pid + "/cmdline", "utf8"); } catch { return ""; } });
    console.log(lines.map((line) => line.split(String.fromCharCode(0)).find((part) => part.startsWith("--user-data-dir="))?.slice("--user-data-dir=".length)).find((path) => path?.startsWith(process.env.ATOMAUT_MEMORY_FOLDER)));
    await browser.close();
  `);
  assert.equal(ran.status, 0, ran.stderr);
  assert.ok(ran.stdout.startsWith(`${folder}/playwright_chromiumdev_profile-`), `${ran.stdout}${ran.stderr}`);
  assert.deepEqual(readdirSync(folder), []);
});

test("HEY-487: a fixture folder a test runner's child makes is in the memory folder, and without a runner on the drive", { skip }, () => {
  const { folder, temporary, environment } = session();
  const script = `console.log(require("node:fs").mkdtempSync(require("node:path").join(require("node:os").tmpdir(), "git-fixture-")));`;
  const made = (mark: Record<string, string>) => spawnSync(process.execPath, ["-e", script], { env: { ...environment, ...mark }, encoding: "utf8" }).stdout.trim();
  assert.equal(dirname(made({ NODE_TEST_CONTEXT: "child" })), folder);
  assert.equal(dirname(made({})), temporary);
});

test("HEY-487: atomaut's own suite makes its run root in the memory folder, removes it, and keeps a base it was given", { skip }, () => {
  const { folder, temporary, environment } = session();
  const given = temporaryDirectory("memory-preload-base-");
  const script = `
    const { default: setup, BASE_ENV, RUN_ROOT_ENV } = await import(${JSON.stringify(join(ROOT, "src/test-host/private-temporary.ts"))});
    const finish = await setup();
    const made = [process.env[RUN_ROOT_ENV], process.env[BASE_ENV]];
    await finish();
    console.log(JSON.stringify([...made, process.env[BASE_ENV] ?? null]));
  `;
  const ran = (over: Record<string, string>): SuiteRunRead => {
    const child = spawnSync(process.execPath, ["--input-type=module", "-e", script], { cwd: ROOT, env: { ...environment, RSTEST: "true", ...over }, encoding: "utf8" });
    assert.equal(child.status, 0, child.stderr);
    return JSON.parse(child.stdout.trim()) as SuiteRunRead;
  };
  const assertInMemory = (over: Record<string, string>) => {
    const [root, base, restored] = ran(over);
    assert.deepEqual([dirname(root), base, restored], [folder, folder, over.A11Y_PRIVATE_TMP_BASE ?? null]);
    assert.equal(existsSync(root), false);
  };
  assertInMemory({});
  assertInMemory({ A11Y_PRIVATE_TMP_BASE: temporary });
  assert.equal(dirname(ran({ A11Y_PRIVATE_TMP_BASE: given })[0]), given);
  const swept = { ATOMAUT_SESSION_TMPDIR: join(temporary, "swept"), ATOMAUT_MEMORY_FOLDER: "", HOME: given };
  const home = join(given, ".cache", "atomaut", "tmp");
  assert.equal(dirname(ran(swept)[0]), home, "a session folder that is gone takes none");
  assert.equal(dirname(ran({ RSTEST: "", ATOMAUT_MEMORY_FOLDER: "" , A11Y_PRIVATE_TMP_BASE: temporary })[0]), temporary);
  assert.deepEqual(readdirSync(folder), []);
});

test("HEY-487: the live reads find the memory available, and a process without both variables is left alone", { skip }, () => {
  const { environment, temporary, run } = session();
  const made = run(`
    import { mkdtempSync } from "node:fs";
    console.log(mkdtempSync(${JSON.stringify(join(temporary, "playwright_chromiumdev_profile-"))}));
  `);
  assert.equal(made.stderr, "", "a fall back would say why");
  for (const name of ["ATOMAUT_MEMORY_FOLDER", "ATOMAUT_SESSION_TMPDIR"]) {
    const without = spawnSync(process.execPath, ["-e", "console.log(require('node:fs').mkdtempSync.name)"], { env: { ...environment, [name]: "" }, encoding: "utf8" });
    assert.deepEqual([without.stdout.trim(), without.stderr], ["mkdtempSync", ""], name);
  }
});
