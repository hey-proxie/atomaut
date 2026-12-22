/**
 * Split out of `src/packaging/gh-identity-declared.test.ts` so the test file and its support stay within 500 lines (max-lines burndown).
 * Moved: FAKE_HOST, REPO, SPAWN, STUB_STATUS, WRAPPER_FILE, configDir, environmentOf, fixturePopulation, fixtureRepo, ghSpawnReachedFromLocally, ghSpawningScripts, hostsYaml, routedConfigParent, trackedSourceFiles, wrapperSandbox.
 */
// @ts-check

import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, existsSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { join, relative } from "node:path";
import { blankComments } from "../lib/blank-comments.ts";
import { localImports } from "../lib/local-import-closure.ts";
import { SPAWNS_GH } from "../acceptance-commands/command-classes-and-declarations.ts";
import { sandboxGitEnv } from "../lib/git-env.ts";
import { HOME_CHECKOUT } from "../project-config.ts";
import { tmpDirForFile } from "../lib/tmp-fixture.ts";

export const REPO = HOME_CHECKOUT;

export /**
 * A workers/leads-style PARENT directory: `declaredGhAccount` appends `/gh` itself when routing by
 * `HERDR_WORKSPACE_ID` (matching `host.json`'s `gh.workers`/`gh.leads`, which name the PARENT, and the
 * wrapper's own `$WORKERS_DIR/gh` / `$LEADS_DIR/gh`). Returns the PARENT, for `host.gh.workers`/`.leads`.
 */
function routedConfigParent(root: string, name: string, login: string): string {
  const parent = join(root, name);
  configDir(join(parent, "gh"), login);
  return parent;
}

export /**
 * A config directory on disk, with a real `hosts.yml` -- `declaredGhAccount`'s default `read` reads real
 * files. `dir` IS the config directory itself: for an explicit `GH_CONFIG_DIR` and for the human fallback
 * (`join(home, ".config/gh")`), that value is what `declaredGhAccount` reads directly.
 */
function configDir(dir: string, login: string): string {
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "hosts.yml"), hostsYaml(login));
  return dir;
}

export /** A `hosts.yml` shaped exactly like `gh auth login` writes one, with an obviously-fake token. */
function hostsYaml(login: string): string {
  return [
    "github.com:",
    "    users:",
    `        ${login}:`,
    "            oauth_token: FAKE_TOKEN_FOR_TEST_DO_NOT_USE_AS_A_CREDENTIAL",
    "    git_protocol: https",
    "    oauth_token: FAKE_TOKEN_FOR_TEST_DO_NOT_USE_AS_A_CREDENTIAL",
    `    user: ${login}`,
    "",
  ].join("\n");
}

export const FAKE_HOST = (root: string) => ({
  schema: 1,
  home: root,
  binDir: join(root, "bin"),
  primary: "test",
  projects: [{ id: "test", checkout: root }],
  gh: {
    workers: join(root, "workers"),
    leads: join(root, "leads"),
    leadsHeader: [],
    leadsWorkspaces: [{ id: "w6", role: "ceo" }, { id: "w2", role: "product-manager" }],
  },
});

export const SPAWN = 'import { execFileSync } from "node:child_process";\nexecFileSync("gh", ["api", "user"]);\n';

export /** The fixture's population, read through the same walk the live tree would use; `fixtureRepo` is removed after. */
function fixturePopulation() {
  const root = fixtureRepo();
  try {
    return ghSpawningScripts(root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

export /**
 * A tiny git repository whose gh-spawning population is KNOWN, so the walk is tested against an answer and
 * not against the size of whichever tree runs the suite (#3234): the old floor of 20 read `HOME_CHECKOUT`,
 * which is a11ign's tree here and went red (`only 7 file(s)`) when `packages/agent-org` left that monorepo.
 * Each file is one case the walk must get right: a direct spawn in each environment, a spawn reached only
 * through an import, and the two that must NOT count -- a spawn that exists only in a comment, and no spawn.
 */
function fixtureRepo(): string {
  const root = mkdtempSync(join(tmpdir(), "gh-population-"));
  const files: Record<string, string> = {
    "packages/cli/src/action/post-comment.ts": SPAWN,
    "packages/control/src/corpus-release.ts": SPAWN,
    "packages/lab/src/lab-spawn.mjs": SPAWN,
    "scripts/direct.mjs": SPAWN,
    "scripts/via-import.mjs": 'import "./helper.mjs";\n',
    "scripts/helper.mjs": SPAWN,
    "scripts/commented.mjs": '// execFileSync("gh", ["api", "user"]) -- prose, not a spawn\n',
    "scripts/no-gh.mjs": "export const x = 1;\n",
    "scripts/ignored.test.ts": SPAWN,
  };
  for (const [file, body] of Object.entries(files)) {
    mkdirSync(join(root, file, ".."), { recursive: true });
    writeFileSync(join(root, file), body);
  }
  const git = (...args: string[]) => execFileSync("git", args, { cwd: root, env: sandboxGitEnv() });
  git("init", "-q");
  git("add", "-A");
  return root;
}

export /** Every file `root` tracks that reaches a `gh` spawn, with WHERE it reaches one and WHICH environment it runs in. */
function ghSpawningScripts(root: string): { file: string; via: string; environment: ReturnType<typeof environmentOf> }[] {
  return trackedSourceFiles(root)
    .map((file) => ({ file, hit: ghSpawnReachedFromLocally(join(root, file)) }))
    .filter((r): r is { file: string; hit: string } => r.hit !== null)
    .map(({ file, hit }) => ({ file, via: relative(root, hit), environment: environmentOf(file) }));
}

export /** Every non-test `.mjs`/`.ts` `root` tracks -- never a glob that could silently match nothing. */
function trackedSourceFiles(root: string): string[] {
  return execFileSync("git", ["ls-files"], { cwd: root, encoding: "utf8", env: sandboxGitEnv() })
    .split("\n")
    .filter((f) => f !== "" && (f.endsWith(".mjs") || f.endsWith(".ts")) && !f.includes(".test."));
}

export /** The environment an entry point runs in, decided by where it lives -- see this file's header for why. */
function environmentOf(file: string): "github-actions" | "control-plane" | "lab" | "agent-host" {
  if (file.startsWith("packages/cli/src/action/")) return "github-actions";
  if (file.startsWith("packages/control/")) return "control-plane";
  if (file.startsWith("packages/lab/")) return "lab";
  return "agent-host";
}

export /**
 * The file whose `gh` spawn `entry` reaches through its local import closure, or `null`. A SMALL LOCAL
 * WALKER, deliberately, rather than importing `host-units.ts`'s own `ghSpawnReachedFrom`: that module
 * also contains the `--is-shallow-repository` check `deriveClosureRequirements` reads as a `history`
 * requirement (#2174's own pinned population), and importing it here would tax this file with a full-clone
 * requirement it does not otherwise need -- `gh-token-jobs.test.ts` keeps the identical small walker for
 * the same reason, rather than reaching for the shared one. COMMENTS ARE STRIPPED FIRST, unlike that
 * file's own version: this walk runs over the WHOLE tree rather than one CI job's named test globs, and a
 * prose example inside a docstring (`execFileSync("gh", ...)`, which this very file's header contains) is
 * exactly the false positive `host-units.ts`'s own `ghSpawnReachedFrom` guards against for the same reason.
 * @param entry @param {Set<string>} [seen]
 * @returns
 */
function ghSpawnReachedFromLocally(entry: string, seen = new Set<string>()): string | null {
  if (seen.has(entry) || !existsSync(entry)) return null;
  seen.add(entry);
  if (SPAWNS_GH.test(blankComments(readFileSync(entry, "utf8")))) return entry;
  for (const next of localImports(entry)) {
    const hit = ghSpawnReachedFromLocally(next, seen);
    if (hit !== null) return hit;
  }
  return null;
}

export const WRAPPER_FILE = (() => {
  const text = readFileSync(fileURLToPath(new URL("../../plugins/github/wrapper/gh", import.meta.url)), "utf8");
  const rendered = join(tmpDirForFile("gh-refuse-render-"), "gh");
  writeFileSync(rendered, text.replace(/@@([A-Za-z0-9]+)@@/g, "/nonexistent/$1"), { mode: 0o755 });
  return rendered;
})();

export const STUB_STATUS = 7; // a status nothing else here returns, so it can only have come from the stub

export function wrapperSandbox() {
  const root = mkdtempSync(join(tmpdir(), "gh-refuse-"));
  const marker = join(root, "reached");
  const ledger = join(root, "ledger.tsv");
  const stub = join(root, "gh-real");
  writeFileSync(stub, `#!/bin/sh\necho "reached" > "${marker}"\necho "CONFIG=<\${GH_CONFIG_DIR-UNSET}>"\nexit ${STUB_STATUS}\n`, { mode: 0o755 });
  const workersDir = join(root, "workers");
  const leadsDir = join(root, "leads");
  for (const dir of [workersDir, leadsDir]) configDir(join(dir, "gh"), "a-bot");
  writeFileSync(join(leadsDir, "workspaces.txt"), "w6\n");
  // The environment is built from NOTHING, never from `process.env`: the test runner may itself run in a workspace or under a config dir.
  const run = (env: Record<string, string>) => {
    const result = spawnSync("sh", [WRAPPER_FILE, "api", "user"], { encoding: "utf8", env: {
      PATH: process.env.PATH ?? "", A11Y_GH_REAL: stub, A11Y_WORKERS_DIR: workersDir, A11Y_LEADS_DIR: leadsDir, A11Y_GH_LEDGER: ledger, ...env } });
    return { status: result.status, stdout: result.stdout, stderr: result.stderr, reached: existsSync(marker), ledgerWritten: existsSync(ledger) };
  };
  return { root, workersDir, leadsDir, run };
}
