/** A run's folders are recorded as trusted in Claude Code's config before it starts, so `--add-dir` raises no trust dialog. No test here writes the real `~/.claude.json`. */
// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- pure config edits, and a temp file
import { test } from "node:test";
import { chmodSync, existsSync, lstatSync, readdirSync, symlinkSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { defectSentence, isDefectSentence, pretrustDefect } from "./trust-defect.ts";
import { trustSentence } from "../pane-screen/safety-prompt.ts";
import type { PanePrompt } from "../pane-screen/safety-prompt.types.ts";
import { claudeConfigPath, ensureTrusted, isTrusted, isUnder, recordsFor, trustRoots, withTrusted, defaultTrustDirectories, isTrustDirectories } from "./claude-trust.ts";
import type { TestConfig } from "./claude-trust.types.ts";
import assert from "node:assert/strict";

const TICKET = "/home/agent/.local/state/atomaut/tickets/A11-1";
const FOLDER = "/home/agent/repos/.tickets/A11-1";
const STATE_ROOT = "/home/agent/.local/state/atomaut/tickets";
const WORKTREE_ROOT = "/home/agent/repos/.tickets";
const ROOTS = [STATE_ROOT, WORKTREE_ROOT];
const TRUSTED = { hasTrustDialogAccepted: true };

/** A temporary directory with a config at `path` holding `config`, or with none when it is undefined. */
function configDirectory(config?: object): TestConfig {
  const directory = temporaryDirectory("claude-trust-");
  const path = join(directory, ".claude.json");
  if (config !== undefined) writeFileSync(path, JSON.stringify(config));
  return { directory, path };
}

test("A11-468: a new directory is recorded as trusted, and every other key and field is kept", () => {
  const config = { numStartups: 3, projects: { [FOLDER]: { allowedTools: ["Bash"], hasTrustDialogAccepted: false }, "/other": { hasTrustDialogAccepted: true, x: 1 } } };
  const { config: next, changed } = withTrusted(config, [FOLDER, TICKET]);
  assert.equal(changed, true);
  assert.deepEqual(next, {
    numStartups: 3,
    projects: { [FOLDER]: { allowedTools: ["Bash"], hasTrustDialogAccepted: true }, "/other": { hasTrustDialogAccepted: true, x: 1 }, [TICKET]: { hasTrustDialogAccepted: true } },
  });
  assert.equal(config.projects[FOLDER].hasTrustDialogAccepted, false, "the config read is not changed in place");
});

test("A11-468: a directory already trusted is left alone, so a second call changes nothing", () => {
  const once = withTrusted({}, [TICKET]).config;
  const twice = withTrusted(once, [TICKET]);
  assert.equal(twice.changed, false);
  assert.equal(twice.config, once);
});

test("A11-468: a directory is keyed by its absolute path, as Claude Code keys `projects`", () => {
  const { config } = withTrusted({}, [`${TICKET}/../A11-1/`]);
  assert.deepEqual(Object.keys(config.projects as object), [TICKET]);
});

test("A11-468: the config is `$CLAUDE_CONFIG_DIR/.claude.json`, else `~/.claude.json`", () => {
  assert.equal(claudeConfigPath({ CLAUDE_CONFIG_DIR: "/cfg" }, "/home/x"), "/cfg/.claude.json");
  assert.equal(claudeConfigPath({}, "/home/x"), "/home/x/.claude.json");
  assert.equal(claudeConfigPath({ CLAUDE_CONFIG_DIR: "" }, "/home/x"), "/home/x/.claude.json");
});

test("A11-468: trustDirs creates a missing config holding only `projects`, the owner's alone", () => {
  const path = join(temporaryDirectory("claude-trust-"), ".claude.json");
  assert.equal(isTrustDirectories([TICKET], { path }), true);
  assert.deepEqual(JSON.parse(readFileSync(path, "utf8")), { projects: { [TICKET]: { hasTrustDialogAccepted: true } } });
  assert.equal(statSync(path).mode & 0o777, 0o600);
});

test("A11-468: trustDirs updates a config that exists, keeping its other keys, its mode, and no temp file beside it", () => {
  const directory = temporaryDirectory("claude-trust-");
  const path = join(directory, ".claude.json");
  writeFileSync(path, JSON.stringify({ userID: "u", projects: { [FOLDER]: { lastCost: 2 } } }));
  chmodSync(path, 0o640);
  assert.equal(isTrustDirectories([FOLDER, TICKET], { path }), true);
  assert.deepEqual(JSON.parse(readFileSync(path, "utf8")), { userID: "u", projects: { [FOLDER]: { lastCost: 2, hasTrustDialogAccepted: true }, [TICKET]: { hasTrustDialogAccepted: true } } });
  assert.equal(statSync(path).mode & 0o777, 0o640);
  assert.deepEqual(readdirSync(directory), [".claude.json"]);
});

test("A11-468: trustDirs writes nothing when every directory is already trusted", () => {
  const path = join(temporaryDirectory("claude-trust-"), ".claude.json");
  const text = JSON.stringify({ projects: { [TICKET]: { hasTrustDialogAccepted: true } } });
  writeFileSync(path, text);
  assert.equal(isTrustDirectories([TICKET], { path }), false);
  assert.equal(readFileSync(path, "utf8"), text);
});

function assertNotOverwritten(path: string, text: string): void {
  writeFileSync(path, text);
  assert.throws(() => isTrustDirectories([TICKET], { path }), (error: Error) => error.message.includes(path));
  assert.equal(readFileSync(path, "utf8"), text);
}

test("A11-468: a config that is not JSON, or not an object, is never overwritten: trustDirs throws, naming the path", () => {
  const directory = temporaryDirectory("claude-trust-");
  const path = join(directory, ".claude.json");
  for (const text of ['{"projects": {', "[1, 2]"]) {
    assertNotOverwritten(path, text);
  }
});

test("A11-468: a symlinked config is written through its link, which stays a link; a link to nothing is refused and left", () => {
  const directory = temporaryDirectory("claude-trust-");
  const real = join(directory, "dotfiles.json");
  const link = join(directory, ".claude.json");
  writeFileSync(real, JSON.stringify({ userID: "u" }));
  symlinkSync(real, link);
  assert.equal(isTrustDirectories([TICKET], { path: link }), true);
  assert.equal(lstatSync(link).isSymbolicLink(), true);
  assert.deepEqual(JSON.parse(readFileSync(real, "utf8")), { userID: "u", projects: { [TICKET]: { hasTrustDialogAccepted: true } } });
  const dangling = join(directory, "dangling.json");
  symlinkSync(join(directory, "gone.json"), dangling);
  assert.throws(() => isTrustDirectories([TICKET], { path: dangling }), (error: Error) => error.message.includes(dangling));
  assert.equal(lstatSync(dangling).isSymbolicLink(), true);
});

test("A11-468, A11-511: in a test run the pool's default writes nothing; outside one it trusts the roots in the config `CLAUDE_CONFIG_DIR` names", () => {
  const directory = temporaryDirectory("claude-trust-");
  defaultTrustDirectories({ ATOMAUT_UNDER_TEST: "1", CLAUDE_CONFIG_DIR: directory }, ROOTS)([TICKET]);
  defaultTrustDirectories({ ATOMAUT_UNDER_TEST: "", CLAUDE_CONFIG_DIR: directory }, ROOTS)([TICKET]);
  assert.equal(existsSync(join(directory, ".claude.json")), false);
  defaultTrustDirectories({ CLAUDE_CONFIG_DIR: directory }, ROOTS)([TICKET, FOLDER]);
  const written = readFileSync(join(directory, ".claude.json"), "utf8");
  assert.deepEqual(JSON.parse(written), { projects: { [STATE_ROOT]: TRUSTED, [WORKTREE_ROOT]: TRUSTED } });
});

function assertProjectsRefused(path: string, projects: string): void {
  const text = `{"userID":"u","projects":${projects}}`;
  writeFileSync(path, text);
  assert.throws(() => isTrustDirectories([TICKET], { path }), (error: Error) => error.message.includes(path) && error.message.includes("`projects` is not a JSON object"));
  assert.equal(readFileSync(path, "utf8"), text, `projects: ${projects} is kept`);
}

test("A11-468: a config whose `projects` is not an object is refused and left as it is", () => {
  assert.throws(() => withTrusted({ projects: "person-data" }, [TICKET]), /`projects` is not a JSON object/);
  const path = join(temporaryDirectory("claude-trust-"), ".claude.json");
  for (const projects of ['"person-data"', "[1]", "null"]) {
    assertProjectsRefused(path, projects);
  }
});

test("A11-468: a change another writer makes between the read and the rename is kept, and the trust is made again on top of it", () => {
  const { directory, path } = configDirectory({ userID: "u" });
  let raced = 0;
  const beforeSwap = () => {
    if (raced++ === 0) writeFileSync(path, JSON.stringify({ userID: "u", theme: "dark", projects: { "/other": { hasTrustDialogAccepted: true } } }));
  };
  assert.equal(isTrustDirectories([TICKET], { path, beforeSwap }), true);
  assert.deepEqual(JSON.parse(readFileSync(path, "utf8")), { userID: "u", theme: "dark", projects: { "/other": { hasTrustDialogAccepted: true }, [TICKET]: { hasTrustDialogAccepted: true } } });
  assert.equal(raced, 2, "one try lost the race, the next won it");
  assert.deepEqual(readdirSync(directory), [".claude.json"]);
});

test("A11-468: a file that changes under every try is left as the other writer left it, and the write throws naming the path", () => {
  const { directory, path } = configDirectory({ n: 0 });
  let writes = 0;
  const beforeSwap = () => { writeFileSync(path, JSON.stringify({ n: ++writes })); };
  assert.throws(() => isTrustDirectories([TICKET], { path, beforeSwap }), (error: Error) => error.message.includes(path) && error.message.includes("changed under each of 5 tries"));
  assert.deepEqual(JSON.parse(readFileSync(path, "utf8")), { n: 5 });
  assert.deepEqual(readdirSync(directory), [".claude.json"], "no temp file is left");
});

test("A11-468: a config another writer creates while a missing one is being made is kept", () => {
  const { path } = configDirectory();
  let isRaced = false;
  const beforeSwap = () => {
    if (!isRaced) writeFileSync(path, JSON.stringify({ userID: "made-meanwhile" }));
    isRaced = true;
  };
  isTrustDirectories([TICKET], { path, beforeSwap });
  assert.deepEqual(JSON.parse(readFileSync(path, "utf8")), { userID: "made-meanwhile", projects: { [TICKET]: { hasTrustDialogAccepted: true } } });
});

test("A11-511: a folder is trusted by its own record or a parent's, by path segment, and only when the dialog was accepted", () => {
  const config = { projects: { "/a/tickets": TRUSTED, "/b/refused": { hasTrustDialogAccepted: false }, "/c/exact": TRUSTED } };
  assert.equal(isTrusted(config, "/c/exact"), true, "an exact record");
  assert.equal(isTrusted(config, "/a/tickets/X/deeper"), true, "a parent's record");
  assert.equal(isTrusted(config, "/a/tickets-old/X"), false, "a sibling that only shares the name's start");
  assert.equal(isTrusted(config, "/b/refused/X"), false, "a record whose dialog was not accepted");
  assert.equal(isTrusted({}, "/a/tickets/X"), false, "no `projects`");
  assert.equal(isTrusted({ projects: { "/": TRUSTED } }, "/anything"), true, "the root folder's record covers everything");
  assert.deepEqual([isUnder("/a/tickets", "/a/tickets"), isUnder("/a/tickets/..x", "/a/tickets"), isUnder("/a/x", "/a/tickets")], [true, true, false]);
});

test("A11-511: the trust roots are the state directory's `tickets` and the worktree root, from settings", () => {
  assert.deepEqual(trustRoots({ stateDir: "/s/agent-org", worktreeRoot: "/r/.tickets" }), ["/s/agent-org/tickets", "/r/.tickets"]);
  assert.deepEqual(trustRoots({ stateDir: "/s", worktreeRoot: "/s/tickets" }), ["/s/tickets"], "one root when both are the same folder");
});

test("A11-511: a run folder under a root gets no record of its own; one outside both roots gets its exact record", () => {
  assert.deepEqual(recordsFor([TICKET, FOLDER], ROOTS), ROOTS);
  assert.deepEqual(recordsFor([TICKET, "/tmp/board-test/folder"], ROOTS), [...ROOTS, "/tmp/board-test/folder"]);
  const { path } = configDirectory({ userID: "u" });
  ensureTrusted([TICKET, "/tmp/board-test/folder"], { path, roots: ROOTS });
  assert.deepEqual(JSON.parse(readFileSync(path, "utf8")).projects, { [STATE_ROOT]: TRUSTED, [WORKTREE_ROOT]: TRUSTED, "/tmp/board-test/folder": TRUSTED });
});

test("A11-511: re-asserting trusted roots writes nothing", () => {
  const { path } = configDirectory({ projects: { [STATE_ROOT]: TRUSTED, [WORKTREE_ROOT]: TRUSTED } });
  const text = readFileSync(path, "utf8");
  ensureTrusted([TICKET, FOLDER], { path, roots: ROOTS });
  assert.equal(readFileSync(path, "utf8"), text, "a write would have reformatted the compact file");
});

test("A11-511: a lost update -- a second writer puts back the copy it read before the board's write -- is found on read-back and written again, keeping that writer's keys", () => {
  const { directory, path } = configDirectory({ userID: "u", projects: { "/other": TRUSTED } });
  const stale = { ...JSON.parse(readFileSync(path, "utf8")), theme: "dark" };
  let clobbers = 0;
  const afterWrite = () => {
    if (clobbers++ === 0) writeFileSync(path, JSON.stringify(stale));
  };
  ensureTrusted([TICKET, FOLDER], { path, roots: ROOTS, afterWrite });
  assert.equal(clobbers, 2, "one write was lost, the second held");
  assert.deepEqual(JSON.parse(readFileSync(path, "utf8")), { userID: "u", theme: "dark", projects: { "/other": TRUSTED, [STATE_ROOT]: TRUSTED, [WORKTREE_ROOT]: TRUSTED } });
  assert.deepEqual(readdirSync(directory), [".claude.json"]);
});

test("A11-511: a second writer that puts back its older copy after every write leaves the folders untrusted, and the check throws naming each folder and the path", () => {
  const { path } = configDirectory({ userID: "u" });
  const stale = readFileSync(path, "utf8");
  const afterWrite = () => { writeFileSync(path, stale); };
  assert.throws(() => ensureTrusted([TICKET, FOLDER], { path, roots: ROOTS, afterWrite }),
    (error: Error) => error.message.includes(`does not trust ${TICKET} or ${FOLDER}`) && error.message.includes(path));
  assert.equal(readFileSync(path, "utf8"), stale);
});

test("A11-511: a config that cannot be read back is a refusal naming the path", () => {
  const { path } = configDirectory({ userID: "u" });
  assert.throws(() => ensureTrusted([TICKET], { path, roots: ROOTS, afterWrite: () => { writeFileSync(path, "{ not json"); } }),
    (error: Error) => error.message.startsWith(`${path}: it could not be read as JSON`));
});

const DEFECT_ROOTS = ["/s/tickets", "/r/.tickets"];
const PLACE = { name: "t-A11-1", folder: "/custom/A11-1", dir: "/elsewhere/A11-1" };
const trustOf = (directory: string | null): PanePrompt => ({ kind: "trust", dir: directory, firstLine: trustSentence(directory) });

test("A11-511: a trust dialog for the run's --add-dir directory, its folder, or a folder under a trust root is a defect", () => {
  assert.deepEqual(pretrustDefect(trustOf(PLACE.dir), PLACE, DEFECT_ROOTS), { dir: PLACE.dir });
  assert.deepEqual(pretrustDefect(trustOf(PLACE.folder), PLACE, DEFECT_ROOTS), { dir: PLACE.folder });
  assert.deepEqual(pretrustDefect(trustOf("/s/tickets/A11-2"), PLACE, DEFECT_ROOTS), { dir: "/s/tickets/A11-2" });
  assert.deepEqual(pretrustDefect(trustOf(null), PLACE, DEFECT_ROOTS), { dir: null }, "a dialog that names no directory, on a run the board started in its own folders");
});

test("A11-511: a trust dialog for a directory elsewhere, any other prompt, and no prompt are not defects", () => {
  assert.equal(pretrustDefect(trustOf("/home/agent/other"), PLACE, DEFECT_ROOTS), null);
  assert.equal(pretrustDefect(trustOf("/s/tickets-old/A11-1"), PLACE, DEFECT_ROOTS), null, "a sibling of a root that only shares its name's start");
  assert.equal(pretrustDefect({ kind: "unrecognised", firstLine: "Pick one", text: "Pick one" }, PLACE, DEFECT_ROOTS), null);
  assert.equal(pretrustDefect({ kind: "safety", command: "rm -rf x", warning: "w", firstLine: "rm" }, PLACE, DEFECT_ROOTS), null);
  assert.equal(pretrustDefect(null, PLACE, DEFECT_ROOTS), null);
});

test("A11-511: the defect sentence is recognised, and the plain trust sentence is not", () => {
  assert.equal(isDefectSentence(defectSentence("/s/tickets/A11-1")), true);
  assert.equal(isDefectSentence(defectSentence(null)), true);
  assert.equal(isDefectSentence(trustSentence("/s/tickets/A11-1")), false);
  assert.equal(isDefectSentence(trustSentence(null)), false);
});
