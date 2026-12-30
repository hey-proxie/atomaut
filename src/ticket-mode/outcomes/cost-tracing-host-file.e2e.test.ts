/**
 * HEY-92 (ADR 0019 step 3): COST TRACING LEFT ROW MODE, AND THE TICKET-SIDE PROGRAMS THAT LOAD IT STILL FIND THE HOST FILE THEIR OWN WAY.
 *
 * `outcomes/reviewer-tokens.ts` used to import `trace/pricing/codex-turns.ts`, so `trace/store.ts`, and the import graph `check:changed` selects by (which counts type imports and paths in strings) reached row mode's
 * `plugins/row-mode.ts` from there. That module registers a host-file reader that falls back to the checkout's own `host.json` when `$ATOMAUT_HOST` is unset. The ticket's decision (Owner, 2026-12-15) is that this
 * fallback was a side effect and not a contract: a ticket-side program that loads cost tracing reads the host file `$ATOMAUT_HOST` names, else the defaults, and registers nothing by importing. Three
 * claims, each run in a child process, one per entry point that loads cost tracing:
 *   1. the entry point, once imported, has not resolved `plugins/row-mode.ts` (a control child that imports it does, so the probe can see it);
 *   2. the host file `$ATOMAUT_HOST` names is the one read, and a host file naming a code host that cannot run is refused by that code host's name;
 *   3. with `$ATOMAUT_HOST` unset the host file is the defaults, and the code host is the bundled GitHub one: an entry point that needed the fallback would fail here.
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import type { ChildRun } from "./cost-tracing-host-file.types.ts";

const SRC = fileURLToPath(new URL("../../", import.meta.url));
const ROW_MODE = "plugins/row-mode.ts";

/** Every ticket-side program that loads cost tracing: the outcome readers, the pool that calls them, and the install programs the pool shares code with. */
const ENTRY_POINTS = [
  "ticket-mode/outcomes/reviewer-tokens.ts",
  "ticket-mode/outcomes/round-tokens.ts",
  "ticket-mode/outcomes/rollup.ts",
  "ticket-mode/pool/pool-context.ts",
  "ticket-mode/pool/pool.ts",
  "install/doctor.ts",
  "install/doctor/doctor-repair.ts",
  "install/doctor/doctor-repair/real-repair-seams.ts",
] as const;


/** A preload that notes every resolution of `plugins/row-mode.ts` in `log`. */
const preloadOf = (log: string): string => String.raw`import { registerHooks } from "node:module";
import { appendFileSync } from "node:fs";
registerHooks({ resolve(specifier, context, nextResolve) {
  const resolved = nextResolve(specifier, context);
  if (resolved.url.endsWith(${JSON.stringify(`/src/${ROW_MODE}`)})) appendFileSync(${JSON.stringify(log)}, "loaded\n");
  return resolved;
} });
`;

/**
 * Runs `code` as an ES module in a child, with `ATOMAUT_HOST` set to `host` and nothing else of the project in its environment.
 * @param code the module's text
 * @param root a directory of the child's own: its working directory, `HOME` and the preload's log
 * @param host the path `ATOMAUT_HOST` names
 */
function runChild(code: string, root: string, host: string): Promise<ChildRun> {
  const log = join(root, "row-mode-loads.txt");
  const preload = join(root, "record-row-mode.mjs");
  writeFileSync(preload, preloadOf(log));
  const environment = { ...process.env, ATOMAUT_HOST: host, HOME: root };
  const child = spawn(process.execPath, ["--import", pathToFileURL(preload).href, "--input-type=module", "-e", code], { env: environment, cwd: root, stdio: ["ignore", "pipe", "pipe"] });
  const out = { stdout: "", stderr: "" };
  child.stdout.on("data", (chunk) => { out.stdout += chunk; });
  child.stderr.on("data", (chunk) => { out.stderr += chunk; });
  return new Promise((done) => child.on("exit", (status) => done({ code: status, ...out, loadedRowMode: existsSync(log) && readFileSync(log, "utf8").length > 0 })));
}

const importOf = (file: string): string => JSON.stringify(pathToFileURL(join(SRC, file)).href);

/** What the child does once `entry` is imported: prints what each claim reads, as one JSON line. */
const probeOf = (entry: string): string => `await import(${importOf(entry)});
const { hostFileTextForRows, loadedCodeHost } = await import(${importOf("plugins/activation/code-host-slot.ts")});
const refused = (() => { try { loadedCodeHost({ ATOMAUT_HOST: process.env.ATOMAUT_HOST }); return null; } catch (error) { return String(error.message); } })();
process.stdout.write(JSON.stringify({ named: hostFileTextForRows({ ATOMAUT_HOST: process.env.ATOMAUT_HOST }), unset: hostFileTextForRows({}), refused, defaulted: loadedCodeHost({}).rows?.tracker }));`;

const NAMES_A_FAKE_CODE_HOST = JSON.stringify({ tickets: { providers: { codeHost: { provider: "fake-codeHost" } } } });

for (const entry of ENTRY_POINTS) {
  test(`${entry} loads without row mode's registration, reads the host file $ATOMAUT_HOST names, and defaults with none`, async () => {
    const root = temporaryDirectory("cost-tracing-host-file-");
    const host = join(root, "host.json");
    writeFileSync(host, NAMES_A_FAKE_CODE_HOST);
    const run = await runChild(probeOf(entry), root, host);
    assert.equal(run.code, 0, run.stderr);
    assert.equal(run.loadedRowMode, false, `${entry} loaded ${ROW_MODE}, which registers the checkout's host-file fallback`);
    const read = JSON.parse(run.stdout);
    assert.equal(read.named, NAMES_A_FAKE_CODE_HOST, "the host file the variable names is the one read");
    assert.match(read.refused, /the code host is fake-codeHost, which has no code to run on a host/, "and the code host it names is the one refused, by name");
    assert.equal(read.unset, null, "with no variable the host file is the defaults: nothing falls back to the checkout's own");
    assert.equal(read.defaulted, "github", "and the defaults name the bundled GitHub code host, whose rows answer");
  });
}

test("CONTROL: a child that imports plugins/row-mode.ts is seen to, so the cases above could have failed", async () => {
  const root = temporaryDirectory("cost-tracing-host-file-control-");
  const host = join(root, "host.json");
  writeFileSync(host, JSON.stringify({ tickets: {} }));
  const run = await runChild(`await import(${importOf(ROW_MODE)}).catch(() => {});`, root, host);
  assert.equal(run.loadedRowMode, true, run.stderr);
});
