/**
 * #1401: NO TEST REACHES A LIVE DEFAULT SEAM UNINJECTED -- a tree-wide guard over every script and every test.
 *
 * A script exports a function whose spawn dependency DEFAULTS to a real call (`{ run = defaultRun }`), and a test
 * calls it without injecting that dependency, so every local suite run performs the real call. On 2026-09-13 that
 * shape was a live Project 2 write (#1400) and five read-only spends of the shared pools (#1405-#1409): worker-capture's
 * census counted 31 `gh` calls from one `npm run test:ts`. All six were fixed that night, and the census at `b79efddb`
 * read 0. This guard is what keeps it at 0.
 *
 * ## What it computes -- from the TypeScript AST, never from a list of seam names
 *
 * The row filed 66 matches of eight seam names. A name list cannot say what a default CALLS, and it missed every
 * seam spelled differently. So, for every `scripts/**` `.mjs` and every test file:
 * - **Seams:** every defaulted spawn dependency -- a destructured `{ run = defaultRun }`, a positional
 *   `(args, run = defaultRun)`, a body default `const { run = defaultRun } = deps`, and a plain alias
 *   `const run = defaultRun`, which no caller can inject at all. The default must resolve to a module function that
 *   spawns something.
 * - **Liveness:** a function spends `gh` through a name when it calls that name with `"gh"`, is itself a `gh`
 *   helper, or hands the name on (as a property, a shorthand or a positional argument) to a function that spends
 *   `gh` through what it receives. Propagated to a fixpoint over EVERY module function, because an undefaulted
 *   helper such as `fetchPRHeadRefPage({ run, page })` otherwise hides every seam that feeds it.
 * - **Carriers:** a module function that calls a live seam's function without injecting it, so the live default
 *   fires beneath it. A test cannot inject through a carrier.
 * - **Findings:** a test call to a live seam's function that does not inject it, or any test call to a carrier.
 *
 * **A11-279: the machine.** `gh` is not the only real call a default can make. A test that switched a plugin off reached
 * `writePlan`'s `deps.outgoing ?? loadOutgoing`; `loadOutgoing` builds `realPluginDependencies`, whose `exec` ran the real
 * `tailscale`, and the agents host's live serves went off. So a function that calls a live root (`realPluginDependencies`,
 * `realExec`, `realExecAsync`), or a module function that does, is a MACHINE default, and two seams are read for it:
 * every shape above whose default is one, and a nullish default read off a positional parameter
 * (`deps.outgoing ?? loadOutgoing`). A machine seam is live by what it defaults to; the gh seams stay live by what they spend.
 *
 * Measured at `27c9621c` (#1401, comment 5656304055), over the whole product tree: 147 defaulted spawn seams, 63 live, 36
 * carriers, 266 test calls to live seams or carriers, 0 findings. Four passes were needed, each finding a population the
 * previous one could not see; the planted fixture below holds every shape they found.
 *
 * PORTED from a11ign/a11ign `packages/lab/src/packaging/` at 95cb57e33 (a11ign/a11ign#3106), where the tool's `.mjs` were walked as
 * `packages/agent-org/src` and stopped being walked when the tool left. It walks this tool's `src/` now. Measured at the port (the
 * tool at agent-org `main` f03041e, by calling `liveSeamFindings` on `toolSources()`/`toolTests()`): 179 defaulted spawn seams,
 * 51 live, 30 carriers, 123 test calls to live seams or carriers examined, 0 findings.
 *
 * ## What it cannot see -- named, so a clean result is not read as more than it is
 *
 * 1. **A test that runs a script as a subprocess.** Calls inside the child are invisible to an AST. The whole-suite
 *    census behind a logging `gh` shim covers those; the stranded-branches CLI tests are the shape (#1430).
 * 2. **A default destructured from a rest element**, as in `withBoardSnapshot`'s
 *    `const { run = defaultRun } = snapshotDeps` where `snapshotDeps` is `...snapshotDeps` of `deps`
 *    (`board-snapshot.ts`). The body-default rule reads only a destructure of a parameter.
 * 3. **A call through a renamed local** (`const f = imported; f()`), a dynamic `import()`, or a package-specifier
 *    import. Imports and re-exports are followed by relative path only (`live-default-seams/name-homes.ts`).
 * 4. **An injected value that is itself live**, such as a test passing `{ run: defaultRun }` it imported.
 * 5. **A nullish default read off anything but a positional parameter**, such as `pluginsApi`'s `seam.deps ?? ...`, where
 *    `seam` is destructured from its options. The refusal in `realExec` (`src/plugins/programs/real-seams.ts`) is what stops a
 *    test that reaches `tailscale` that way.
 *
 * ## The live assertion
 *
 * The positive control that this can return a finding is the planted fixture test below; the controls that it examined the real population are the named members of the population control. An empty list is only evidence with both of those green.
 * Since step 9 of A11-160 no file outside `plugins/github` spawns `gh` (`gh-call-ratchet.test.ts`), so the real tree holds no live default seam and nothing is examined: an empty population is the end state, not a broken walk. What shows the walk can still find one is the planted fixture, and what keeps a seam from coming back is the ratchet.
 * A machine seam (A11-279) may stay in the tree, as `writePlan`'s does: what must not is a test that reaches it uninjected, which the findings below hold to none.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { toolSources, toolTests } from "../tool-copy/tool-source.ts";
import { GH } from "./gh-spending.ts";
import { liveSeamFindings } from "./seam-analysis.ts";

export { liveSeamFindings } from "./seam-analysis.ts";

/** The fixture's local-only command, assembled for the same reason: `git-spawn-classification.test.ts` reads a
 *  spelled `x("git", ...)` in this file's text as a real unscrubbed git spawn, and this file spawns nothing. */
const GIT = ["g", "i", "t"].join("");

/** The real tree: every `.mjs` of the tool's own source, and every test file of the tool. */
function realTree() {
  return { scripts: toolSources().filter((f) => /\.(mjs|ts)$/.test(f.path)), tests: toolTests() };
}

/** The planted fixture: every shape the four enumeration passes found, and one that must NOT count. */

const FIXTURE_SCRIPT = `
import { execFileSync } from "node:child_process";
const defaultRun = (cmd, args) => execFileSync(cmd, args, { encoding: "utf8" });
const ghHelper = (args, run = defaultRun) => run("${GH}", args);
export function readDirect({ run = defaultRun } = {}) { return run("${GH}", ["api", "x"]); }
function pageOf({ run, page }) { return run("${GH}", ["api", String(page)]); }
export function readThroughHelper({ run = defaultRun } = {}) { return pageOf({ run, page: 1 }); }
export function readPositional(deps = {}) { const { run = defaultRun } = deps; return ghHelper(["pr", "view"], run); }
export function readAliased() { const run = defaultRun; return run("${GH}", ["issue", "list"]); }
export function carrierOfDirect() { return readDirect(); }
export function localOnly({ run = defaultRun } = {}) { return run("${GIT}", ["status"]); }
`;
const FIXTURE_TEST = `
import { readDirect, readThroughHelper, readPositional, readAliased, carrierOfDirect, localOnly } from "../fixture-live.mjs";
readDirect();
readDirect({ run: () => "" });
readThroughHelper();
readPositional();
readPositional({ run: () => "" });
readAliased();
carrierOfDirect();
localOnly();
`;
const FIXTURE = {
  scripts: [{ path: "src/fixture-live.mjs", text: FIXTURE_SCRIPT }],
  tests: [{ path: "src/packaging/fixture-live.test.ts", text: FIXTURE_TEST }],
};

test("#1401 POSITIVE CONTROL: the planted fixture yields exactly its five uninjected live calls, and none of the rest", () => {
  const { findings, live } = liveSeamFindings(FIXTURE);
  assert.deepEqual(findings.map((f) => `${f.line}:${f.fn}`), [
    "3:readDirect",
    "5:readThroughHelper",
    "6:readPositional",
    "8:readAliased",
    "9:carrierOfDirect",
  ], "a bare direct call, one through an undefaulted helper, a body default handed on positionally, a non-injectable "
    + "alias, and a carrier -- while the injected calls (lines 4 and 7) and the git-only seam (line 10) are not findings");
  assert.ok(live.every((s) => s.fn !== "localOnly"), "a seam that only spawns git is not live");
});

/** A11-279: a plan writer whose outgoing plugin defaults, through a nullish read of its deps, to one built on the real plugin deps; a writer whose default reaches nothing; and the real exec as a default. */
const MACHINE_SCRIPT = `
import { realExec, realPluginDependencies } from "./active.ts";
export async function loadOutgoing(plugin) { const deps = realPluginDependencies({ env: process.env }); return plugin.release(deps); }
function quiet() { return null; }
export async function writePlan(plan, deps, confirmed) { const outgoing = await (deps.outgoing ?? loadOutgoing)(plan.leaves); return [outgoing, confirmed]; }
export function writeQuiet(plan, deps) { return (deps.outgoing ?? quiet)(plan); }
export function probe({ exec = realExec } = {}) { return exec("tailscale", ["status"]); }
`;
const MACHINE_TEST = `
import { writePlan, writeQuiet, probe } from "../fixture-machine.ts";
await writePlan(plan, { hostPath: "/x", log }, []);
await writePlan(plan, { hostPath: "/x", log, outgoing: async () => stub }, []);
writeQuiet(plan, { hostPath: "/x" });
probe();
probe({ exec: stub });
`;
const MACHINE_FIXTURE = {
  scripts: [{ path: "src/fixture-machine.ts", text: MACHINE_SCRIPT }],
  tests: [{ path: "src/packaging/fixture-machine.test.ts", text: MACHINE_TEST }],
};

test("A11-279 POSITIVE CONTROL: a nullish default to a function that builds the real plugin deps, and the real exec as a default, are found where a test reaches them uninjected", () => {
  const { findings, live } = liveSeamFindings(MACHINE_FIXTURE);
  assert.deepEqual(findings.map((f) => `${f.line}:${f.fn} ${f.via}`), ["3:writePlan outgoing (nullish)", "6:probe exec (destructured)"],
    "the uninjected writePlan and probe calls -- while the injected calls (lines 4 and 7) and the nullish default that reaches nothing (line 5) are not findings");
  assert.deepEqual(live.map((seam) => `${seam.fn} ${seam.key} ${seam.reach}`), ["writePlan outgoing machine", "probe exec machine"]);
});

/** The shapes a split file takes: the default, the helper it is handed to and the machine function each in a module of their own, and an entry that only re-exports, which is what the test imports. */
const SPLIT_FIXTURE = {
  scripts: [
    { path: "src/split.ts", text: `export { readSplit } from "./split/reads.ts";\nexport * from "./split/probes.ts";` },
    { path: "src/split/runner.ts", text: `import { execFileSync } from "node:child_process";\nexport const defaultRun = (cmd, args) => execFileSync(cmd, args);\nexport const machineRun = (args) => realExec("tailscale", args);` },
    { path: "src/split/page.ts", text: `export function pageOf({ run }) { return run("${GH}", ["api"]); }` },
    { path: "src/split/reads.ts", text: `import { defaultRun as spawned } from "./runner.ts";\nimport { pageOf } from "./page.ts";\nexport function readSplit({ run = spawned } = {}) { return pageOf({ run }); }` },
    { path: "src/split/probes.ts", text: `import { machineRun } from "./runner.ts";\nexport function probeSplit(run = machineRun) { return run(["status"]); }` },
  ],
  tests: [{ path: "src/split.test.ts", text: `import { readSplit, probeSplit } from "./split.ts";\nreadSplit();\nreadSplit({ run: stub });\nprobeSplit();\nprobeSplit(stub);` }],
};

test("POSITIVE CONTROL: a default, a helper and a machine function in modules of their own are still found, through an entry that only re-exports them", () => {
  const { findings, live } = liveSeamFindings(SPLIT_FIXTURE);
  assert.deepEqual(live.map((seam) => `${seam.file} ${seam.fn} ${seam.reach}`), ["src/split/reads.ts readSplit gh", "src/split/probes.ts probeSplit machine"]);
  assert.deepEqual(findings.map((f) => `${f.line}:${f.fn}`), ["2:readSplit", "4:probeSplit"], "the uninjected calls, and not the injected ones (lines 3 and 5)");
});

test("#1401 THE LIVE ASSERTION: no test in the tree calls a live default seam without injecting it", () => {
  const { findings, live } = liveSeamFindings(realTree());
  assert.deepEqual(live.filter((seam) => seam.reach === "gh").map((seam) => `${seam.file} ${seam.fn}`), [], "a live default seam is back in the tree: a `gh` spawn belongs in plugins/github, behind the code host");
  assert.deepEqual(findings, [],
    `these test calls reach a live default seam without injecting it -- each performs a real ${GH} call, or reaches `
    + `this machine through the real plugin deps or exec, on every local run:\n  ${findings.map((f) => `${f.test}:${f.line} -> ${f.fn} (${f.via})`).join("\n  ")}`);
});

test("#1401 POPULATION CONTROL: named seams from the enumeration are classified as it found them", () => {
  const { live, seams } = liveSeamFindings(realTree());
  const isLive = (file: string, function_: string) => live.some((s) => s.file === file && s.fn === function_);
  const expectedLive: Array<[string, string, string]> = [
  ];
  for (const [file, function_, why] of expectedLive) assert.ok(isLive(file, function_), `${file} ${function_} should be live: ${why}`);
  assert.ok(seams.some((s) => s.file === "src/lib/git/worktree-git.ts" && s.fn === "cleanliness" && !s.live),
    "and a seam that spawns only git is collected but not live");
  assert.ok(live.some((s) => s.file === "src/plugins/management/cli/plan-write.ts" && s.fn === "writePlan" && s.key === "outgoing" && s.shape === "nullish" && s.reach === "machine"),
    "A11-279: writePlan's `deps.outgoing ?? loadOutgoing`, the seam a test took the agents host's serves off through, is a live machine seam");
});
