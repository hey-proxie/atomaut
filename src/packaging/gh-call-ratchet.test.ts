// eslint-disable-next-line clean-code-book/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- reads two JSON files and the source tree; nothing here reaches gh or herdr
/**
 * No file outside `plugins/github/` may call `gh`: a file that gains a call is refused by name. A failing check stops a call before it merges, where a filed row would let it land and ask someone to undo it.
 * The tree is read through the inventory's own scanner, so the two cannot disagree about what a call is.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { buildInventory, judgedRoot, type Inventory } from "./gh-call-inventory.ts";

/** The command the fixtures name, never written as a literal call in this file: the acceptance gate reads a spawn of the quoted name as a test that needs a token. */
const COMMAND = "gh";
/** The committed baseline: what may be there. The inventory says what is there, and it is not committed, so no copy of it can bless a new call. */
const BASELINE_PATH = "docs/gh-call-baseline.json";
/** The ticket port's directory, which is not exempt: it is a port of types and delegates and holds no call, so a call there is refused like any other. */
const PORT_DIRECTORY = "src/ticket-port/";
/** The plugin's directory: exempt by path, because it is where a `gh` call is meant to be. */
const PLUGIN_DIRECTORY = "plugins/github/";
/**
 * What needs no baseline entry: a file under the plugin's directory.
 * @param file the file's path in the tree
 */
const isExempt = (file: string): boolean => file.startsWith(PLUGIN_DIRECTORY);

type Allowance = { spawns: number; calls: number };
type Baseline = { files: Record<string, Allowance> };

const WHERE_NEW_CODE_GOES = "A call to GitHub belongs in `plugins/github/`, behind the codeHost contract (`src/plugins/contracts/code-host.ts`): not into a baselined file, and do not raise the baseline.";

const spawn = (callee: string, args: string[]): string => `${callee}("${COMMAND}", [${args.map((arg) => JSON.stringify(arg)).join(", ")}]);\n`;

/**
 * Judges `after` against the baseline that `before` would be written as. Every control below goes through this, so none can touch the committed baseline.
 * @param before the tree the baseline is written from
 * @param after the tree that is judged
 */
function judge(before: Record<string, string>, after: Record<string, string>): { baseline: Baseline; found: string[]; inventory: Inventory } {
  const old = tree(before);
  const next = tree(after);
  try {
    return judgeRoots(old.root, next.root);
  } finally {
    old.done();
    next.done();
  }
}

function judgeRoots(before: string, after: string): { baseline: Baseline; found: string[]; inventory: Inventory } {
  const baseline = baselineOf(buildInventory(before));
  const inventory = buildInventory(after);
  return { baseline, inventory, found: offenders(inventory, baseline) };
}

/**
 * A throwaway tree with the files written under it, removed by the caller through the returned `done`.
 * @param files the file texts, keyed by their path under the tree
 */
function tree(files: Record<string, string>): { root: string; done: () => void } {
  const root = mkdtempSync(join(tmpdir(), "gh-call-ratchet-"));
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
  return { root, done: () => rmSync(root, { recursive: true, force: true }) };
}

/**
 * One line per offender, each naming the file and both numbers; empty when the tree holds no more than the baseline allows. A count below its entry, or a baselined file that is gone, is not reported: otherwise every pull request that removed a call would edit the baseline and overlap every other.
 * @param inventory the scanned tree
 * @param baseline the allowances the tree is judged against
 */
function offenders(inventory: Inventory, baseline: Baseline): string[] {
  const found: string[] = [];
  for (const [file, entry] of Object.entries(inventory.files)) {
    const offence = offenceOf(file, entry, baseline);
    if (offence !== undefined) found.push(offence);
  }
  return found;
}

function offenceOf(file: string, entry: Inventory["files"][string], baseline: Baseline): string | undefined {
  if (isExempt(file)) return undefined;
  const have = allowanceOf(entry);
  const allowed = Object.hasOwn(baseline.files, file) ? baseline.files[file]! : undefined;
  if (allowed === undefined) return `${file}: a new file that calls the tracker's CLI (spawns ${have.spawns}, calls ${have.calls}) and has no entry in ${BASELINE_PATH}`;
  if (have.spawns <= allowed.spawns && have.calls <= allowed.calls) return undefined;
  return `${file}: spawns ${have.spawns} (baseline ${allowed.spawns}), calls ${have.calls} (baseline ${allowed.calls})`;
}

/**
 * What the inventory says of a file, in the baseline's two numbers. `calls` is the sum of the shape counts.
 * @param entry the inventory's entry for one file
 */
function allowanceOf(entry: Inventory["files"][string]): Allowance {
  return { spawns: entry.spawns, calls: Object.values(entry.calls).reduce((sum, count) => sum + count, 0) };
}

/**
 * The baseline a tree would be written as: every inventory file outside the exemptions.
 * @param inventory the scanned tree
 */
function baselineOf(inventory: Inventory): Baseline {
  const files: Record<string, Allowance> = {};
  for (const [file, entry] of Object.entries(inventory.files)) {
    if (!isExempt(file)) files[file] = allowanceOf(entry);
  }
  return { files };
}

const BASE = { "src/a.ts": spawn("execFileSync", ["issue", "list"]), "src/b.ts": "export const none = 1;\n" };

test("the committed baseline admits today's tree: the real inventory yields no offender, and the scan is not vacuous", () => {
  const root = judgedRoot();
  const baseline: Baseline = JSON.parse(readFileSync(join(root, BASELINE_PATH), "utf8"));
  const inventory = buildInventory(root);
  const found = offenders(inventory, baseline);
  assert.deepEqual(found, [], `${found.join("\n")}\n${WHERE_NEW_CODE_GOES}`);
  const plugin = Object.keys(inventory.files).filter((file) => file.startsWith(PLUGIN_DIRECTORY));
  assert.ok(plugin.length > 0 && plugin.some((file) => inventory.files[file]!.spawns > 0), `${PLUGIN_DIRECTORY} is not in the inventory with a spawn: the scan does not see the plugin, so its exemption exempts nothing`);
  assert.ok(Object.keys(inventory.files).some((file) => /\.sh$/.test(file)), "no shell script is in the inventory: the scan does not read them");
  assert.ok((inventory.files["plugins/github/wrapper/gh"]?.spawns ?? 0) > 0, "the routing wrapper (a shell script with no extension, the GitHub plugin's since A11-160) is not in the inventory with a spawn: the scan does not read a plugin's shell scripts, so its exemption exempts nothing");
  for (const file of Object.keys(baseline.files)) assert.ok(!isExempt(file), `${file} is in the baseline though its directory is exempt`);
});

test("THE LAST STEP OF A11-160: the baseline holds no file, and every call the inventory finds is the plugin's", () => {
  const root = judgedRoot();
  const baseline: Baseline = JSON.parse(readFileSync(join(root, BASELINE_PATH), "utf8"));
  assert.deepEqual(baseline.files, {}, "the baseline lists a file: no file outside `plugins/github/` may call gh, so there is nothing to allow");
  const outside = Object.keys(buildInventory(root).files).filter((file) => !isExempt(file));
  assert.deepEqual(outside, [], `these files outside ${PLUGIN_DIRECTORY} spawn gh or hold a gh call shape:\n${outside.join("\n")}\n${WHERE_NEW_CODE_GOES}`);
});

test("the plugin is in the real inventory with the adapter it moved there, and neither it nor the ticket port is in the baseline: the exemption is by path and the port holds no call", () => {
  const root = judgedRoot();
  const baseline: Baseline = JSON.parse(readFileSync(join(root, BASELINE_PATH), "utf8"));
  const inventory = buildInventory(root);
  const adapter = `${PLUGIN_DIRECTORY}rows/adapter.ts`;
  assert.ok(Object.hasOwn(inventory.files, adapter), `${adapter} is not in the inventory, so the exemption has nothing to exempt`);
  assert.ok(Object.hasOwn(inventory.files, `${PLUGIN_DIRECTORY}gh.ts`), `${PLUGIN_DIRECTORY}gh.ts, where the gh process is started, is not in the inventory`);
  assert.deepEqual(Object.keys(baseline.files).filter(isExempt), [], "the baseline lists a file under an exempt directory, which the exemption makes unnecessary");
  assert.deepEqual(Object.keys(inventory.files).filter((file) => file.startsWith(PORT_DIRECTORY)), [], "the ticket port holds a gh call: it belongs in the plugin, behind the code host's rows");
  assert.deepEqual(Object.keys(baseline.files).filter((file) => file.startsWith(PORT_DIRECTORY)), [], "the baseline lists a file of the ticket port, which holds no call");
});

test("negative control: a new file that spawns the command outside the port is reported by its name", () => {
  const { found, baseline } = judge(BASE, { ...BASE, "src/extra.ts": spawn("spawnSync", ["pr", "view"]) });
  assert.deepEqual(Object.keys(baseline.files), ["src/a.ts"], "the baseline holds the base tree's one spawner and not the extra file");
  assert.equal(found.length, 1);
  for (const pattern of [/^src\/extra\.ts: /, /spawns 1/, /calls 1/]) assert.match(found[0]!, pattern);
  assert.deepEqual(judge(BASE, BASE).found, [], "CONTROL: the same tree with no extra file is not reported");
});

test("negative control: a baselined file that gains a call site is reported with both numbers", () => {
  const { found } = judge(BASE, { ...BASE, "src/a.ts": spawn("execFileSync", ["issue", "list"]) + spawn("execFileSync", ["issue", "view"]) });
  assert.equal(found.length, 1);
  for (const pattern of [/^src\/a\.ts: /, /spawns 2 \(baseline 1\)/, /calls 2 \(baseline 1\)/]) assert.match(found[0]!, pattern);
});

test("negative control: either number rising alone is enough: a shape written beside an existing spawn, and a spawn whose arguments are built elsewhere", () => {
  const wrapped = (shapes: string[][]): string => `const run = (args: string[]) => execFileSync("${COMMAND}", args);\n${shapes.map((shape) => `run(${JSON.stringify(shape)});\n`).join("")}`;
  const before = { "src/w.ts": wrapped([["issue", "list"]]) };
  const calls = judge(before, { "src/w.ts": wrapped([["issue", "list"], ["pr", "view"]]) });
  assert.equal(calls.found.length, 1);
  assert.match(calls.found[0]!, /spawns 1 \(baseline 1\)/);
  assert.match(calls.found[0]!, /calls 2 \(baseline 1\)/);
  const spawns = judge(before, { "src/w.ts": `${wrapped([["issue", "list"]])}execFileSync("${COMMAND}", somewhereElse);\n` });
  assert.equal(spawns.found.length, 1);
  assert.match(spawns.found[0]!, /spawns 2 \(baseline 1\)/);
  assert.match(spawns.found[0]!, /calls 1 \(baseline 1\)/);
});

test("a new file that spawns the command in plugins/ or scripts/ is reported by its name, unless it is the GitHub plugin's", () => {
  const extra = spawn("spawnSync", ["pr", "view"]);
  const other = judge(BASE, { ...BASE, "plugins/linear/extra.ts": extra });
  assert.equal(other.found.length, 1, "another plugin may not call gh");
  assert.match(other.found[0]!, /^plugins\/linear\/extra\.ts: /);
  const script = judge(BASE, { ...BASE, "scripts/extra.ts": extra });
  assert.equal(script.found.length, 1, "a script may not either");
  assert.match(script.found[0]!, /^scripts\/extra\.ts: /);
  const inPlugin = judge(BASE, { ...BASE, [`${PLUGIN_DIRECTORY}extra.ts`]: extra });
  assert.ok(Object.hasOwn(inPlugin.inventory.files, `${PLUGIN_DIRECTORY}extra.ts`), "the inventory lists the file in the plugin, so an empty report is the exemption and not a file nobody saw");
  assert.deepEqual(inPlugin.found, []);
});

test("a shell script that runs the command is reported by its name, and one that only mentions it is not", () => {
  const runs = `#!/bin/sh\n# posts the report\n${COMMAND} issue comment 1 --body "$BODY"\nout="$(${COMMAND} run list)"\n`;
  const mentions = `#!/bin/sh\n# ${COMMAND} issue list is how this was done\nbranch="agent/${COMMAND}-wrapper"\n${COMMAND}-real auth status\necho "${COMMAND}"\n`;
  const without = judge(BASE, { ...BASE, "host/post.sh": mentions });
  assert.ok(!Object.hasOwn(without.inventory.files, "host/post.sh"), "a comment, a branch name, a different binary and an echoed word are not a spawn");
  assert.deepEqual(without.found, []);
  const reported = judge(BASE, { ...BASE, "host/post.sh": runs });
  assert.equal(reported.found.length, 1);
  assert.match(reported.found[0]!, /^host\/post\.sh: a new file that calls the tracker's CLI \(spawns 2, calls 0\)/, "named, with both runs of the command word counted");
  const named = judge(BASE, { ...BASE, "host/wrapper": `#!/usr/bin/env bash\n${COMMAND} pr list\n` });
  assert.equal(named.found.length, 1, "a script with no extension is read by its shebang");
  assert.deepEqual(judge(BASE, { ...BASE, "host/notes.txt": `${COMMAND} pr list\n` }).found, [], "CONTROL: a file that is no script is not read");
  assert.deepEqual(judge(BASE, { ...BASE, [`${PLUGIN_DIRECTORY}install.sh`]: runs }).found, [], "a shell script in the plugin is the plugin's");
});

test("the same new file placed under src/ticket-port/ IS reported: the port's exemption is gone, and only the plugin's directory is exempt", () => {
  const extra = spawn("spawnSync", ["pr", "view"]);
  const outside = judge(BASE, { ...BASE, "src/extra.ts": extra });
  const inside = judge(BASE, { ...BASE, [`${PORT_DIRECTORY}extra.ts`]: extra });
  assert.equal(outside.found.length, 1, "CONTROL: outside the port the same text is reported");
  assert.ok(Object.hasOwn(inside.inventory.files, `${PORT_DIRECTORY}extra.ts`), "the inventory lists the file in the port");
  assert.equal(inside.found.length, 1, "and the port is no exception");
  assert.match(inside.found[0]!, /^src\/ticket-port\/extra\.ts: /);
});

test("the shrink door: a file whose count has fallen, and a baselined file that is gone, are NOT reported", () => {
  const two = { "src/a.ts": spawn("execFileSync", ["issue", "list"]) + spawn("execFileSync", ["issue", "view"]), "src/gone.ts": spawn("execFileSync", ["pr", "list"]) };
  const fallen = judge(two, { "src/a.ts": spawn("execFileSync", ["issue", "list"]), "src/gone.ts": two["src/gone.ts"] });
  assert.deepEqual(fallen.baseline.files["src/a.ts"], { spawns: 2, calls: 2 }, "the baseline holds the larger count");
  assert.deepEqual(allowanceOf(fallen.inventory.files["src/a.ts"]!), { spawns: 1, calls: 1 }, "the tree holds the smaller one, so the empty report is a fall and not a file nobody read");
  assert.deepEqual(fallen.found, []);
  const gone = judge(two, { "src/a.ts": two["src/a.ts"] });
  assert.ok(Object.hasOwn(gone.baseline.files, "src/gone.ts"), "the baseline still names the file that is gone");
  assert.ok(!Object.hasOwn(gone.inventory.files, "src/gone.ts"));
  assert.deepEqual(gone.found, []);
});

test("test files are not counted: the inventory's own rule, asserted here too", () => {
  const withTest = { ...BASE, "src/extra.test.ts": spawn("spawnSync", ["pr", "view"]) };
  const { found, inventory } = judge(BASE, withTest);
  assert.ok(!Object.hasOwn(inventory.files, "src/extra.test.ts"), "the inventory lists a test file");
  assert.deepEqual(found, []);
  assert.equal(judge(BASE, { ...BASE, "src/extra.ts": withTest["src/extra.test.ts"] }).found.length, 1, "CONTROL: the same text in a non-test file is reported");
});
