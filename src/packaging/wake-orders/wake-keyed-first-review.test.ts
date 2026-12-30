/**
 * #3264: A KEYED REPOSITORY'S FIRST REVIEW CANNOT FOLLOW THE TICK'S OWN REMEDY, and a second host act the tick never names stands behind it.
 *
 * Measured 2026-10-03 on `a11ign/screenreader-worker#2`: `reviewer-screenreader-worker-2` was `UNDELIVERED` for 92 minutes (45 ticks) and
 * `orchestrator` cleared it by hand. Two refusals, each of which must now name something that works:
 *
 *   (1) the DEPENDENCY remedy  `linkKeyedDependencies` told the operator to `pnpm install` in a clone that, for a repository whose FIRST pull request
 *                              adds the root `package.json`, has no manifest -- `ERR_PNPM_NO_PKG_MANIFEST`. Without `<clone>/package.json` the
 *                              remedy installs from the TREE's and moves the result in; WITH one the text is the old text, unchanged
 *   (2) the TRUST note         herdr's `blocked during startup` for a keyed reviewer whose clone has no `trust_level = "trusted"` entry in the reviewer's
 *                              codex config now names the file and the entry; any other refusal, and a trusted clone, read as before
 *
 * THE FAILING CONTROL (3a) is a run against the OLD code, recorded on the row: a clone with no manifest and a tree declaring `tsx` printed
 * `cd <clone> && pnpm install --no-lockfile`. The assertions that follow cannot pass on that text (`doesNotMatch`), and the positive control (3b) holds
 * the old text where it is still right. POSITIVE CONTROLS ARE IN THIS FILE, each next to the assertion it serves (`.claude/rules/guards-and-assertions.md`).
 * The readers take the project from `$ATOMAUT_HOST` at import, so the host file is written and the environment set before the dynamic imports below.
 */
import assert from "node:assert/strict";
import { cpSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, afterEach, test } from "node:test";
import { fileURLToPath } from "node:url";

/** The clone the recorded keyed project's host names for the key `agent-org`. */
const CLONE = "/home/agent/repos/agent-org";

const SCRATCH = mkdtempSync(join(tmpdir(), "wake-keyed-first-review-"));
after(() => rmSync(SCRATCH, { recursive: true, force: true }));
const PROJECT = join(SCRATCH, "project");
cpSync(fileURLToPath(new URL("../fixtures/keyed-repo-review/project", import.meta.url)), PROJECT, { recursive: true });
const HOST_FILE = join(SCRATCH, "host.json");
writeFileSync(HOST_FILE, JSON.stringify({ schema: 1, home: SCRATCH, binDir: join(SCRATCH, "bin"), primary: "fixture", clones: { "agent-org": CLONE },
  projects: [{ id: "fixture", checkout: PROJECT }],
  gh: { workers: join(SCRATCH, "workers"), leads: join(SCRATCH, "leads"), leadsHeader: [], leadsWorkspaces: [] } }));
process.env.ATOMAUT_HOST = HOST_FILE;
const { linkKeyedDependencies } = await import("../../prompt-session/reviewer-repoint/tree-dependencies.ts");
const { forgetActivation } = await import("../../plugins/active.ts");

afterEach(() => forgetActivation());

/**
 * The filesystem `linkKeyedDependencies` reads: file contents by path, and the directories that exist. Nothing is linked, so `symlinkSync` is never reached.
 * @param files the file contents, by path
 * @param directories the directories that exist
 */
function linkFs(files: Record<string, string>, directories: string[]) {
  const fs = { existsSync: (p: string) => Object.hasOwn(files, p) || directories.includes(p), readFileSync: (p: string) => files[p], mkdirSync: () => undefined,
    readdirSync: () => [], lstatSync: () => undefined, readlinkSync: () => "", symlinkSync: () => undefined, rmSync: () => undefined };
  return fs as never;
}
const TREE_MANIFEST = { "/t/package.json": JSON.stringify({ name: "x", private: true, devDependencies: { tsx: "4.0.0" } }) };
/** The remedy that did not work: `pnpm install` in a clone with no manifest. */
const OLD_REMEDY = /cd \/c && pnpm install --no-lockfile/;
/** The install of #3386 failing, so these cases read the REFUSAL and no process is run (the default install is `pnpm` in `/t`). */
const offline = () => { throw new Error("offline"); };

test("(1) a clone with NO `package.json` is not told to `pnpm install` there: the remedy installs from the tree and moves `node_modules` in", () => {
  const reason = String(linkKeyedDependencies({ path: "/t", repoRoot: "/c", fs: linkFs(TREE_MANIFEST, []), install: offline }));
  assert.match(reason, /`tsx`, which \/t\/package\.json declares/, "it still names what is missing and where it is declared");
  assert.doesNotMatch(reason, OLD_REMEDY, "FAILING CONTROL (3a): the old text, which the clone cannot carry out");
  assert.match(reason, /cd \/t && pnpm install --no-lockfile --ignore-scripts/, "it names the install that works, in the TREE, which has the manifest");
  assert.doesNotMatch(reason, /--frozen-lockfile/, "and never a frozen install, which needs a lockfile the repository may not have: atomaut has none (#113)");
  assert.match(reason, /rm -rf \/c\/node_modules && cp -a \/t\/node_modules \/c\/node_modules/, "and the replacement that puts the result where the next tick looks (#3386: `mv` nests it over a clone that has one)");
  assert.doesNotMatch(reason, /\bmv\b.*\/t\/node_modules/, "FAILING CONTROL (3a) of #3386: the old `mv`, which cannot be carried out over an existing `node_modules`");
  assert.match(reason, /ERR_PNPM_NO_PKG_MANIFEST/, "and says why, so the next operator does not 'simplify' it back");
  assert.doesNotMatch(reason, /\bnpm\b/, "and no npm spelling of it (#2896)");
});

test("(1) a clone WITH a manifest still gets the old text, unchanged", () => {
  const files = { ...TREE_MANIFEST, "/c/package.json": "{}" };
  const reason = String(linkKeyedDependencies({ path: "/t", repoRoot: "/c", fs: linkFs(files, []), install: offline }));
  assert.match(reason, OLD_REMEDY, "POSITIVE CONTROL (3b): the old remedy, present where it works");
  assert.match(reason, /which installs every declared dependency and writes no lockfile$/);
  assert.doesNotMatch(reason, /--ignore-scripts|ERR_PNPM_NO_PKG_MANIFEST/, "and none of the new one");
  const reasonWithoutManifest = String(linkKeyedDependencies({ path: "/t", repoRoot: "/c", fs: linkFs(TREE_MANIFEST, []), install: offline }));
  assert.doesNotMatch(reasonWithoutManifest, OLD_REMEDY);
});
