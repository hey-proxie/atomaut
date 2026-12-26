// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- every `gh` spawn named or fixtured below is a STRING inside a fixture or a comment, never a real invocation: this file reads `hosts.yml` fixtures and walks the local import closure with its own small copy of `host-units.ts`'s `ghSpawnReachedFrom` (see that function's own header for why this file keeps its own rather than importing it), and makes no network call and starts no `gh` process.
/**
 * The live guard checks the seam for the agent-host environment, not every gh-spawning file, because each of those files defines its own local gh helper and none can be wired in one edit. host.json is read for real because it is checked in and the same on every machine, while the gh config directories are faked because they exist only on the agent host. The explicit-directory test compares the whole source string, because the random temp directory name can contain the fixture's workspace id. The population's `git ls-files` is answered by a stand-in. The wrapper script and the unreadable host declaration, which need a process of their own, are in `gh-identity-declared.e2e.test.ts`.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, existsSync, readFileSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { declaredGhAccount } from "../../gh/gh-identity.ts";
import { homeHostConfig } from "../../host/host-config.ts";
import { blankComments } from "../../lib/blank-comments.ts";
import { byText } from "../../lib/text/by-text.ts";
import { localImports } from "../../lib/local-import-closure.ts";
import { SPAWNS_GH } from "../../acceptance-commands/command-classes-and-declarations.ts";
import { sandboxGitEnvironment } from "../../lib/git-environment.ts";
import { answeringProgramsSync } from "../../lib/stand-ins/stand-in-programs.test.support.ts";
import type { StandIn } from "../../lib/stand-ins/stand-in-programs.test.support.types.ts";
import { configDirectory, hostsYaml } from "./gh-identity-declared.test.support.ts";
import type { RootRunner, SpawnReach } from "./gh-identity-declared.types.ts";

const withTemporaryRoot = (run: RootRunner) => {
  const root = mkdtempSync(join(tmpdir(), "gh-identity-"));
  try {
    run(root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
};

/**
 * A workers/leads-style PARENT directory: `declaredGhAccount` appends `/gh` itself when routing by
 * `HERDR_WORKSPACE_ID` (matching `host.json`'s `gh.workers`/`gh.leads`, which name the PARENT, and the
 * wrapper's own `$WORKERS_DIR/gh` / `$LEADS_DIR/gh`). Returns the PARENT, for `host.gh.workers`/`.leads`.
 * @param root the temporary directory the test owns
 * @param name the parent directory's name under root
 * @param login the account the config directory's hosts.yml names
 */
function routedConfigParent(root: string, name: string, login: string): string {
  const parent = join(root, name);
  configDirectory(join(parent, "gh"), login);
  return parent;
}

const FAKE_HOST = (root: string) => ({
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

test("#1984: declaredGhAccount reads an explicit GH_CONFIG_DIR off its OWN hosts.yml, and it wins outright", () => {
  withTemporaryRoot((root) => {
    const directory = configDirectory(join(root, "explicit"), "a-declared-login");
    const account = declaredGhAccount({ env: { GH_CONFIG_DIR: directory, HERDR_WORKSPACE_ID: "w6" }, host: FAKE_HOST(root) });
    assert.equal(account.login, "a-declared-login");
    assert.equal(account.source, `declared via GH_CONFIG_DIR=${directory}`);
    assert.doesNotMatch(account.source, /HERDR_WORKSPACE_ID/);

    assert.ok(!JSON.stringify(account).includes("FAKE_TOKEN_FOR_TEST_DO_NOT_USE"),
      "the credential beside `user:` in hosts.yml must never reach a diagnostic value");
  });
});

test("#1984: an empty GH_CONFIG_DIR is unset to the wrapper, and so it is here", () => {
  withTemporaryRoot((root) => {
    const leads = routedConfigParent(root, "leads", "a11ign-ai-leads");
    const account = declaredGhAccount({ env: { GH_CONFIG_DIR: "", HERDR_WORKSPACE_ID: "w6" },
      host: { ...FAKE_HOST(root), gh: { ...FAKE_HOST(root).gh, leads } } });
    assert.equal(account.login, "a11ign-ai-leads");
  });
});

test("#1984: GH_CONFIG_DIR naming a directory with no readable hosts.yml is UNKNOWN, not the human account", () => {
  withTemporaryRoot((root) => {
    const account = declaredGhAccount({ env: { GH_CONFIG_DIR: join(root, "nothing-here") }, host: FAKE_HOST(root) });
    assert.equal(account.login, null);
    assert.match(account.source, /UNKNOWN/);
    assert.match(account.source, /nothing-here/, "the directory it tried is named, so the reader can go look");
  });
});

test("#1984: a hosts.yml naming ANOTHER host before github.com never reports that host's login (reviewer-2692)", () => {
  withTemporaryRoot((root) => {
    const directory = join(root, "explicit");
    mkdirSync(directory, { recursive: true });
    writeFileSync(join(directory, "hosts.yml"), [
      "git.example-enterprise.com:",
      "    users:",
      "        wrong-account:",
      "            oauth_token: FAKE_TOKEN_FOR_TEST_DO_NOT_USE_AS_A_CREDENTIAL",
      "    git_protocol: https",
      "    oauth_token: FAKE_TOKEN_FOR_TEST_DO_NOT_USE_AS_A_CREDENTIAL",
      "    user: wrong-account",
      "github.com:",
      "    users:",
      "        a11ign-ai-workers:",
      "            oauth_token: FAKE_TOKEN_FOR_TEST_DO_NOT_USE_AS_A_CREDENTIAL",
      "    git_protocol: https",
      "    oauth_token: FAKE_TOKEN_FOR_TEST_DO_NOT_USE_AS_A_CREDENTIAL",
      "    user: a11ign-ai-workers",
      "",
    ].join("\n"));
    const account = declaredGhAccount({ env: { GH_CONFIG_DIR: directory } });
    assert.equal(account.login, "a11ign-ai-workers",
      "the OTHER host's block sits first in the file and must never win");
    assert.notEqual(account.login, "wrong-account");
  });
});

test("#1984: a hosts.yml with NO github.com block is UNKNOWN, even when another host names a login", () => {
  withTemporaryRoot((root) => {
    const directory = join(root, "explicit");
    mkdirSync(directory, { recursive: true });
    writeFileSync(join(directory, "hosts.yml"), [
      "git.example-enterprise.com:",
      "    git_protocol: https",
      "    user: wrong-account",
      "",
    ].join("\n"));
    const account = declaredGhAccount({ env: { GH_CONFIG_DIR: directory } });
    assert.equal(account.login, null, "a login for a different host is not a login for github.com");
    assert.match(account.source, /UNKNOWN/);
  });
});

test("#1984: HERDR_WORKSPACE_ID on the leads list routes to the leads config, every other id to workers", () => {
  withTemporaryRoot((root) => {
    const leads = routedConfigParent(root, "leads-gh", "a11ign-ai-leads");
    const workers = routedConfigParent(root, "workers-gh", "a11ign-ai-workers");
    const host = { ...FAKE_HOST(root), gh: { ...FAKE_HOST(root).gh, leads, workers } };

    const onLeads = declaredGhAccount({ env: { HERDR_WORKSPACE_ID: "w6" }, host });
    assert.equal(onLeads.login, "a11ign-ai-leads");
    assert.match(onLeads.source, /HERDR_WORKSPACE_ID=w6/);

    const offLeads = declaredGhAccount({ env: { HERDR_WORKSPACE_ID: "some-other-workspace" }, host });
    assert.equal(offLeads.login, "a11ign-ai-workers",
      "chairman's ruling (#1950, #2333): every workspace NOT on the leads list gets the workers account -- "
      + "there is no allow-list to fall through past any more");
  });
});

test("#1984: a workspace routed to a config that is not installed is UNKNOWN -- the wrapper REFUSES, it never falls back to the human account", () => {
  withTemporaryRoot((root) => {
    const host = FAKE_HOST(root);
    const account = declaredGhAccount({ env: { HERDR_WORKSPACE_ID: "an-agent-workspace" }, host });
    assert.equal(account.login, null);
    assert.match(account.source, /UNKNOWN/);
    assert.match(account.source, /REFUSES/i);
    assert.ok(!account.source.includes(".config/gh"),
      "this must never resolve to the human's own config dir -- that IS the fallback #1950 forbids");
  });
});

test("#3665: with neither variable set, the wrapper REFUSES (#3642), so the account is UNKNOWN even when a human config exists", () => {
  withTemporaryRoot((root) => {
    configDirectory(join(root, ".config/gh"), "a-human-login");
    const account = declaredGhAccount({ env: {}, host: FAKE_HOST(root) });
    assert.equal(account.login, null, "naming the human here would name an account for a call the wrapper will not make");
    assert.match(account.source, /UNKNOWN/);
    assert.match(account.source, /REFUSES/);
    assert.doesNotMatch(account.source, /declared as the human account|a-human-login/);
  });
});

test("#1984: with neither variable set and no human config either, declaredGhAccount is UNKNOWN, never a guess", () => {
  withTemporaryRoot((root) => {
    const account = declaredGhAccount({ env: {}, host: FAKE_HOST(root) });
    assert.equal(account.login, null);
    assert.match(account.source, /UNKNOWN/);
    assert.match(account.source, /GH_TOKEN/, "names WHY this is the honest answer here, not silence");
  });
});

const SPAWN = 'import { execFileSync } from "node:child_process";\nexecFileSync("gh", ["api", "user"]);\n';

/** The fixture's population, read through the same walk the live tree would use; `fixtureRepo` is removed after. */
function fixturePopulation() {
  const root = fixtureRepository();
  try {
    return answeringProgramsSync(listsEveryFile(root), () => ghSpawningScripts(root));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

/**
 * `git ls-files` in `root`, a folder where every file is one git tracks: nothing is ignored, so the listing is the folder's files.
 * @param root the folder git is asked about
 */
const listsEveryFile = (root: string): StandIn => ({ file, args, cwd }) => {
  if (cwd !== root || file !== "git" || args.join(" ") !== "ls-files") return undefined;
  const files = readdirSync(root, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile());
  return { stdout: files.map((entry) => `${relative(root, join(entry.parentPath, entry.name))}\n`).join("") };
};

/**
 * A tiny tracked tree whose gh-spawning population is known, so the walk is tested against an answer and not against the size of whichever tree runs the suite.
 */
function fixtureRepository(): string {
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
  return root;
}

/**
 * Every file `root` tracks that reaches a `gh` spawn, with WHERE it reaches one and WHICH environment it runs in.
 * @param root the tracked tree to walk
 */
function ghSpawningScripts(root: string): { file: string; via: string; environment: ReturnType<typeof environmentOf> }[] {
  return trackedSourceFiles(root)
    .map((file) => ({ file, hit: ghSpawnReachedFromLocally(join(root, file)) }))
    .filter((r): r is SpawnReach => r.hit !== null)
    .map(({ file, hit }) => ({ file, via: relative(root, hit), environment: environmentOf(file) }));
}

/**
 * Every non-test `.mjs`/`.ts` `root` tracks, never a glob that could silently match nothing.
 * @param root the tracked tree to list
 */
function trackedSourceFiles(root: string): string[] {
  return execFileSync("git", ["ls-files"], { cwd: root, encoding: "utf8", env: sandboxGitEnvironment() })
    .split("\n")
    .filter((f) => f !== "" && (f.endsWith(".mjs") || f.endsWith(".ts")) && !f.includes(".test."));
}

/**
 * The environment an entry point runs in, decided by where it lives. An action step decides by GH_TOKEN and gh-token-jobs.test.ts covers it; control and lab are the fleet and the corpus, owned by their own nested CLAUDE.md.
 * @param file a tracked path, relative to the repository root
 */
function environmentOf(file: string): "github-actions" | "control-plane" | "lab" | "agent-host" {
  if (file.startsWith("packages/cli/src/action/")) return "github-actions";
  if (file.startsWith("packages/control/")) return "control-plane";
  if (file.startsWith("packages/lab/")) return "lab";
  return "agent-host";
}

/**
 * The file whose `gh` spawn `entry` reaches through its local import closure, or `null`. It walks its own small copy rather than `host-units.ts`'s, because importing that would add a full-clone requirement this file does not need. Comments are stripped first, so a prose example of a spawn inside a docstring is not a hit.
 * @param entry the file to start the walk from
 * @param seen the files already visited, so an import cycle ends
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

test("#1984: the gh-spawning population is real -- a walk that matched nothing must FAIL, not pass vacuously", () => {
  const population = fixturePopulation();
  assert.deepEqual(population.map((p) => p.file).toSorted(byText), [
    "packages/cli/src/action/post-comment.ts",
    "packages/control/src/corpus-release.ts",
    "packages/lab/src/lab-spawn.mjs",
    "scripts/direct.mjs",
    "scripts/helper.mjs",
    "scripts/via-import.mjs",
  ]);
  assert.equal(population.find((p) => p.file === "scripts/via-import.mjs")?.via, "scripts/helper.mjs");

  const environments = Object.fromEntries(population.map((p) => [p.file, p.environment]));
  assert.equal(environments["packages/cli/src/action/post-comment.ts"], "github-actions");
  assert.equal(environments["packages/control/src/corpus-release.ts"], "control-plane");
  assert.equal(environments["packages/lab/src/lab-spawn.mjs"], "lab");
  assert.equal(environments["scripts/direct.mjs"], "agent-host",
    "the environments already excluded must not have swallowed the whole population -- if they did, the "
    + "classifier is over-broad and this guard is protecting nothing");
});

test("#1984: declaredGhAccount resolves BOTH agent-host routing branches from this host's own leads list", () => {
  const agentHost = fixturePopulation().filter((p) => p.environment === "agent-host");
  assert.ok(agentHost.length > 0, "positive control: see the population test above");

  const host = homeHostConfig();
  const leadsId = host.gh.leadsWorkspaces[0]?.id;
  assert.ok(leadsId, "host.json must name at least one leads workspace, or the leads branch below is untested");

  const read = ((path: string) => {
    if (path.endsWith("hosts.yml")) return hostsYaml("simulated-login");
    throw Object.assign(new Error("ENOENT"), { code: "ENOENT" });
  }) as typeof readFileSync;

  for (const [label, environment] of [
    ["a leads workspace", { HERDR_WORKSPACE_ID: leadsId }],
    ["a workers workspace", { HERDR_WORKSPACE_ID: "not-a-leads-workspace-id" }],
  ] as const) {
    const account = declaredGhAccount({ env: environment, read });
    assert.equal(account.login, "simulated-login",
      `declaredGhAccount answered UNKNOWN for ${label} once its config directory exists (${account.source}) `
      + `-- every one of the ${agentHost.length} agent-host scripts in the population runs under exactly `
      + "this routing, so the seam they would depend on does not currently work here");
  }
});
