/**
 * TAKING A HOLD MUST NOT SUCCEED SILENTLY OVER SOMEBODY ELSE'S (#266).
 *
 * `gh pr edit --add-label` is idempotent, so taking a PR another session holds succeeds and prints the
 * same nothing as taking a free one. That is this repo's most-recorded shape — an operation whose
 * success says nothing about what it did — so the decision is a pure function with three distinct
 * outcomes, and the two that matter cannot be produced on demand against a live API.
 * The unit tests call only pure functions, so none reaches gh; the tests that run the CLI do so over a gh stub.
 * A steal names the holders it displaces and then reads the labels back, because two label writes can half-succeed and a zero exit only means the request was accepted.
 */
// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh
import test from "node:test";
import assert from "node:assert/strict";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const PR_HOLD_CLI = fileURLToPath(new URL("../pulls/pr-hold.ts", import.meta.url));
/** The exit code pr-hold.ts documents for DISPLACED_NOT_HELD. */
const DISPLACED_NOT_HELD_EXIT = 3;
const PR = "9001";

const EXECUTABLE = 0o755;

/**
 * The stub: `pr view --json labels` reads the state; `pr edit` writes it, or exits 1 where the state says to.
 * A process stub is the only way to test a CLI against the program it starts.
 */
const STUB_GH = `#!/usr/bin/env node
const fs = require("fs");
const path = require("path");
const statePath = path.join(__dirname, "state.json");
const args = process.argv.slice(2);
fs.appendFileSync(path.join(__dirname, "argv.log"), args.join(" ") + "\\n");
const state = JSON.parse(fs.readFileSync(statePath, "utf8"));
const flag = (name) => { const at = args.indexOf(name); return at < 0 ? null : args[at + 1]; };
if (args[0] === "pr" && args[1] === "view") {
  const fields = flag("--json");
  if (fields === "labels") process.stdout.write(JSON.stringify({ labels: state.labels.map((name) => ({ name })) }));
  else if (fields === "comments") process.stdout.write(JSON.stringify({ comments: (state.comments || []).map((body) => ({ body })) }));
  else process.stdout.write(JSON.stringify({ autoMergeRequest: null, state: "OPEN" }));
  process.exit(0);
}
if (args[0] === "pr" && args[1] === "comment") {
  state.comments = (state.comments || []).concat([flag("--body")]);
  fs.writeFileSync(statePath, JSON.stringify(state));
  process.exit(0);
}
if (args[0] === "label" && args[1] === "create") {
  if (state.failCreate) { process.stderr.write("simulated: label create is forbidden\\n"); process.exit(1); }
  state.repoLabels = (state.repoLabels || []).concat([args[2]]);
  state.descriptions = Object.assign({}, state.descriptions, { [args[2]]: flag("--description") });
  fs.writeFileSync(statePath, JSON.stringify(state));
  process.exit(0);
}
if (args[0] === "pr" && args[1] === "edit") {
  const remove = flag("--remove-label");
  const add = flag("--add-label");
  if (remove !== null && state.failRemoveOf === remove) { process.stderr.write("simulated: removing " + remove + " failed\\n"); process.exit(1); }
  if (remove !== null) state.labels = state.labels.filter((label) => label !== remove);
  if (add !== null && state.failAdd) { process.stderr.write("simulated: API rate limit already exceeded\\n"); process.exit(1); }
  if (add !== null && state.repoLabels && !state.repoLabels.includes(add)) { process.stderr.write("'" + add + "' not found\\n"); process.exit(1); }
  if (add !== null) state.labels.push(add);
  fs.writeFileSync(statePath, JSON.stringify(state));
  process.exit(0);
}
process.exit(1);
`;

/** `repoLabels`, when given, is the set of labels the repository HAS: `pr edit --add-label` of any other answers "not found", as `gh` does. */
type HoldStubState = { labels: string[], failAdd?: boolean, failRemoveOf?: string, repoLabels?: string[], failCreate?: boolean };

/**
 * Runs `pr-hold.ts` for PR 9001 with the stub first on PATH and no token in the environment.
 * The host's declaration is passed through, because without it the CLI refuses before it calls gh.
 * @param state the PR's labels and the failure switches the stub reads
 * @param argv the command's arguments after the PR number
 */
function withStubbedHold(state: HoldStubState, ...argv: string[]) {
  const dir = mkdtempSync(join(tmpdir(), "pr-hold-1481-"));
  try {
    writeStubFiles(dir, state);
    return runHoldCli(dir, argv);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function writeStubFiles(dir: string, state: HoldStubState) {
  writeFileSync(join(dir, "state.json"), JSON.stringify(state));
  writeFileSync(join(dir, "gh"), STUB_GH);
  chmodSync(join(dir, "gh"), EXECUTABLE);
}

function runHoldCli(dir: string, argv: string[]) {
  const spawned = spawnSync(process.execPath, [PR_HOLD_CLI, PR, ...argv],
    { encoding: "utf8", env: { PATH: `${dir}:${process.env.PATH ?? ""}`, HOME: process.env.HOME ?? "",
      ...(process.env.ATOMAUT_HOST && { ATOMAUT_HOST: process.env.ATOMAUT_HOST }) } });
  const after = JSON.parse(readFileSync(join(dir, "state.json"), "utf8")) as
    { labels: string[]; comments?: string[]; repoLabels?: string[]; descriptions?: Record<string, string> };
  const calls = readFileSync(join(dir, "argv.log"), "utf8").split("\n").filter(Boolean);
  return { status: spawned.status, stdout: spawned.stdout, stderr: spawned.stderr, labels: after.labels, comments: after.comments ?? [], calls,
    repoLabels: after.repoLabels ?? [], descriptions: after.descriptions ?? {} };
}

test("END TO END (#1481): over `gh`, a --steal removes the other hold, then the ADD fails -- exit 3, the removal landed, and the argument lists were the plugin's", () => {
  const result = withStubbedHold({ labels: ["hold:dispatcher", "lane:any"], failAdd: true }, "--session=worker-judge", "--steal");
  assert.equal(result.status, DISPLACED_NOT_HELD_EXIT, `a failure after a landed removal must be DISPLACED_NOT_HELD; got ${result.status}: ${result.stderr}`);
  assert.match(result.stderr, /^#9001: DISPLACED BUT NOT HELD \(exit 3\) -- removed hold:dispatcher; /m);
  assert.match(result.stderr, /hold:worker-judge was NOT added: [\s\S]*simulated: API rate limit already exceeded/);
  assert.deepEqual(result.labels, ["lane:any"], "the removal LANDED and the add did not -- read from the stub's state");
  const removeAt = result.calls.findIndex((c) => c.includes("--remove-label hold:dispatcher"));
  const addAt = result.calls.findIndex((c) => c.includes("--add-label hold:worker-judge"));
  assert.ok(removeAt !== -1 && addAt > removeAt, `the removal must precede the failing add: ${JSON.stringify(result.calls)}`);
});

test("END TO END (#3862): over `gh`, the first hold by a session CREATES its label, with the description the hand-made ones carry, and holds the PR", () => {
  const result = withStubbedHold({ labels: [], repoLabels: ["lane:any"] }, "--session=worker-new");
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(result.labels, ["hold:worker-new"], "read from the stub's state: the label LANDED on the PR");
  const created = result.calls.filter((c) => c.startsWith("label create"));
  assert.equal(created.length, 1, JSON.stringify(result.calls));
  assert.match(created[0], /^label create hold:worker-new .*--repo \S+/, "the repository is named, not inferred from a cwd");
  assert.equal(result.descriptions["hold:worker-new"], "This PR is HELD by worker-new and must not merge.");
  assert.deepEqual(result.repoLabels, ["lane:any", "hold:worker-new"]);
});
