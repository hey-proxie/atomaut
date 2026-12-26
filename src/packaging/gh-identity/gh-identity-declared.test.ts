// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- every `gh` spawn named or fixtured below is a STRING inside a fixture or a comment, never a real invocation: this file reads `hosts.yml` fixtures and walks the local import closure with its own small copy of `host-units.ts`'s `ghSpawnReachedFrom` (see that function's own header for why this file keeps its own rather than importing it), and makes no network call and starts no `gh` process.
/**
 * The live guard checks the seam for the agent-host environment, not every gh-spawning file, because each of those files defines its own local gh helper and none can be wired in one edit. host.json is read for real because it is checked in and the same on every machine, while the gh config directories are faked because they exist only on the agent host. The explicit-directory test compares the whole source string, because the random temp directory name can contain the fixture's workspace id. homeHostConfig memoises its read for the life of the process, so its refusal is provoked in a subprocess, and the file must name a primary project that exists because project-config.ts reads that first.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, existsSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { join, relative } from "node:path";
import { declaredGhAccount } from "../../gh/gh-identity.ts";
import { homeHostConfig } from "../../host/host-config.ts";
import { blankComments } from "../../lib/blank-comments.ts";
import { byText } from "../../lib/text/by-text.ts";
import { localImports } from "../../lib/local-import-closure.ts";
import { SPAWNS_GH } from "../../acceptance-commands/command-classes-and-declarations.ts";
import { sandboxGitEnvironment } from "../../lib/git-environment.ts";
import { HOME_CHECKOUT } from "../../project/project-config.ts";
import { temporaryDirectoryForFile } from "../../lib/temporary-fixture.ts";
import type { RootRunner, RouteExpectation, SpawnReach } from "./gh-identity-declared.types.ts";

const REPO = HOME_CHECKOUT;

const withTemporaryRoot = (prefix: string, run: RootRunner) => {
  const root = mkdtempSync(join(tmpdir(), prefix));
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

/**
 * A config directory on disk, with a real `hosts.yml` -- `declaredGhAccount`'s default `read` reads real
 * files. `directory` IS the config directory itself: for an explicit `GH_CONFIG_DIR` and for the human fallback
 * (`join(home, ".config/gh")`), that value is what `declaredGhAccount` reads directly.
 * @param directory the config directory to create
 * @param login the account the hosts.yml names
 */
function configDirectory(directory: string, login: string): string {
  mkdirSync(directory, { recursive: true });
  writeFileSync(join(directory, "hosts.yml"), hostsYaml(login));
  return directory;
}

/**
 * A `hosts.yml` shaped exactly like `gh auth login` writes one, with an obviously-fake token.
 * @param login the account name the file names
 */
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
  withTemporaryRoot("gh-identity-", (root) => {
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
  withTemporaryRoot("gh-identity-", (root) => {
    const leads = routedConfigParent(root, "leads", "a11ign-ai-leads");
    const account = declaredGhAccount({ env: { GH_CONFIG_DIR: "", HERDR_WORKSPACE_ID: "w6" },
      host: { ...FAKE_HOST(root), gh: { ...FAKE_HOST(root).gh, leads } } });
    assert.equal(account.login, "a11ign-ai-leads");
  });
});

test("#1984: GH_CONFIG_DIR naming a directory with no readable hosts.yml is UNKNOWN, not the human account", () => {
  withTemporaryRoot("gh-identity-", (root) => {
    const account = declaredGhAccount({ env: { GH_CONFIG_DIR: join(root, "nothing-here") }, host: FAKE_HOST(root) });
    assert.equal(account.login, null);
    assert.match(account.source, /UNKNOWN/);
    assert.match(account.source, /nothing-here/, "the directory it tried is named, so the reader can go look");
  });
});

test("#1984: a hosts.yml naming ANOTHER host before github.com never reports that host's login (reviewer-2692)", () => {
  withTemporaryRoot("gh-identity-", (root) => {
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
  withTemporaryRoot("gh-identity-", (root) => {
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
  withTemporaryRoot("gh-identity-", (root) => {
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
  withTemporaryRoot("gh-identity-", (root) => {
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
  withTemporaryRoot("gh-identity-", (root) => {
    configDirectory(join(root, ".config/gh"), "a-human-login");
    const account = declaredGhAccount({ env: {}, host: FAKE_HOST(root) });
    assert.equal(account.login, null, "naming the human here would name an account for a call the wrapper will not make");
    assert.match(account.source, /UNKNOWN/);
    assert.match(account.source, /REFUSES/);
    assert.doesNotMatch(account.source, /declared as the human account|a-human-login/);
  });
});

test("#1984: with neither variable set and no human config either, declaredGhAccount is UNKNOWN, never a guess", () => {
  withTemporaryRoot("gh-identity-", (root) => {
    const account = declaredGhAccount({ env: {}, host: FAKE_HOST(root) });
    assert.equal(account.login, null);
    assert.match(account.source, /UNKNOWN/);
    assert.match(account.source, /GH_TOKEN/, "names WHY this is the honest answer here, not silence");
  });
});

test("#1984: an unreadable host declaration degrades to UNKNOWN rather than crashing the caller", () => {
  const script = `
    import(${JSON.stringify(new URL("../../gh/gh-identity.ts", import.meta.url).href)}).then((m) => {
      const account = m.declaredGhAccount({ env: {} });
      process.stdout.write(JSON.stringify(account));
    });
  `;
  withTemporaryRoot("gh-identity-bad-host-", (directory) => {
    const hostFile = join(directory, "host.json");
    writeFileSync(hostFile, JSON.stringify({ schema: 1, primary: "a11ign", projects: [{ id: "a11ign", checkout: REPO }] }));
    const out = execFileSync(process.execPath, ["--input-type=module", "-e", script], {
      encoding: "utf8",
      env: { ...process.env, ATOMAUT_HOST: hostFile },
    });
    const account = JSON.parse(out);
    assert.equal(account.login, null);
    assert.match(account.source, /UNKNOWN/);
    assert.match(account.source, /host declaration could not be read/);
  });
});

const SPAWN = 'import { execFileSync } from "node:child_process";\nexecFileSync("gh", ["api", "user"]);\n';

/** The fixture's population, read through the same walk the live tree would use; `fixtureRepo` is removed after. */
function fixturePopulation() {
  const root = fixtureRepository();
  try {
    return ghSpawningScripts(root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

/**
 * A tiny git repository whose gh-spawning population is known, so the walk is tested against an answer and not against the size of whichever tree runs the suite.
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
  const git = (...arguments_: string[]) => execFileSync("git", arguments_, { cwd: root, env: sandboxGitEnvironment() });
  git("init", "-q");
  git("add", "-A");
  return root;
}

/**
 * Every file `root` tracks that reaches a `gh` spawn, with WHERE it reaches one and WHICH environment it runs in.
 * @param root the git repository to walk
 */
function ghSpawningScripts(root: string): { file: string; via: string; environment: ReturnType<typeof environmentOf> }[] {
  return trackedSourceFiles(root)
    .map((file) => ({ file, hit: ghSpawnReachedFromLocally(join(root, file)) }))
    .filter((r): r is SpawnReach => r.hit !== null)
    .map(({ file, hit }) => ({ file, via: relative(root, hit), environment: environmentOf(file) }));
}

/**
 * Every non-test `.mjs`/`.ts` `root` tracks, never a glob that could silently match nothing.
 * @param root the git repository to list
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

/** The wrapper text, rendered with a regex because host-units.ts needs the project's git history. */
const WRAPPER_FILE = (() => {
  const text = readFileSync(fileURLToPath(new URL("../../../plugins/github/wrapper/gh", import.meta.url)), "utf8");
  const rendered = join(temporaryDirectoryForFile("gh-refuse-render-"), "gh");
  writeFileSync(rendered, text.replaceAll(/@@([A-Za-z0-9]+)@@/g, "/nonexistent/$1"), { mode: 0o755 });
  return rendered;
})();
/** A status nothing else here returns, so it can only have come from the stub. */
const STUB_STATUS = 7;

const assertRouteNamesConfig = (run: ReturnType<typeof wrapperSandbox>["run"], { what, env, config }: RouteExpectation) => {
  const result = run(env);
  assert.equal(result.reached, true, `${what}: the stub ran`);
  assert.equal(result.status, STUB_STATUS, `${what}: gh-real's own status is the wrapper's`);
  assert.equal(result.stdout.trim(), `CONFIG=<${config}>`, what);
  assert.doesNotMatch(result.stderr, /no workspace id and no GH_CONFIG_DIR/, what);
};

const withWrapperSandbox = (run: (sandbox: ReturnType<typeof wrapperSandbox>) => void) => {
  const sandbox = wrapperSandbox();
  try {
    run(sandbox);
  } finally {
    rmSync(sandbox.root, { recursive: true, force: true });
  }
};

/** The wrapper runs with an environment built from nothing, never from process.env, because the test runner may itself run in a workspace or under a config dir. */
function wrapperSandbox() {
  const root = mkdtempSync(join(tmpdir(), "gh-refuse-"));
  const marker = join(root, "reached");
  const ledger = join(root, "ledger.tsv");
  const stub = join(root, "gh-real");
  writeFileSync(stub, `#!/bin/sh\necho "reached" > "${marker}"\necho "CONFIG=<\${GH_CONFIG_DIR-UNSET}>"\nexit ${STUB_STATUS}\n`, { mode: 0o755 });
  const workersDirectory = join(root, "workers");
  const leadsDirectory = join(root, "leads");
  for (const directory of [workersDirectory, leadsDirectory]) configDirectory(join(directory, "gh"), "a-bot");
  writeFileSync(join(leadsDirectory, "workspaces.txt"), "w6\n");
  const run = (environment: Record<string, string>) => {
    const result = spawnSync("sh", [WRAPPER_FILE, "api", "user"], { encoding: "utf8", env: {
      PATH: process.env.PATH ?? "", A11Y_GH_REAL: stub, A11Y_WORKERS_DIR: workersDirectory, A11Y_LEADS_DIR: leadsDirectory, A11Y_GH_LEDGER: ledger, ...environment } });
    return { status: result.status, stdout: result.stdout, stderr: result.stderr, reached: existsSync(marker), ledgerWritten: existsSync(ledger) };
  };
  return { root, workersDirectory, leadsDirectory, run };
}

test("#3642: with no HERDR_WORKSPACE_ID and no GH_CONFIG_DIR the wrapper REFUSES, runs nothing, names both bot dirs and writes no ledger line", () => {
  withWrapperSandbox(({ workersDirectory, leadsDirectory, run }) => {
    const result = run({});
    assert.notEqual(result.status, 0, "a refusal is a non-zero exit");
    assert.notEqual(result.status, STUB_STATUS, "and it is the wrapper's own, not the stub's");
    assert.equal(result.reached, false, "gh-real never ran: this is the whole point, the call would have been the human's");
    assert.equal(result.stdout, "", "nothing on stdout for a caller to parse as an answer");
    assert.match(result.stderr, /no workspace id and no GH_CONFIG_DIR/);
    assert.ok(result.stderr.includes(`${workersDirectory}/gh`), "names the workers dir");
    assert.ok(result.stderr.includes(`${leadsDirectory}/gh`), "names the leads dir");
    assert.match(result.stderr, /export GH_CONFIG_DIR=/, "and says what to do about it");
    assert.equal(result.stderr.trimEnd().split("\n").length, 1, "ONE line: `git push` shows its credential helper's stderr and a caller reads it there");
    assert.equal(result.ledgerWritten, false, "a refusal that ran no call writes no ledger line");
  });
});

test("#3642: an EMPTY HERDR_WORKSPACE_ID and an EMPTY GH_CONFIG_DIR are unset to the wrapper, so they refuse too", () => {
  withWrapperSandbox(({ run }) => {
    const result = run({ HERDR_WORKSPACE_ID: "", GH_CONFIG_DIR: "" });
    assert.notEqual(result.status, 0);
    assert.equal(result.reached, false);
    assert.match(result.stderr, /no workspace id and no GH_CONFIG_DIR/);
  });
});

test("#3642: the routes that name an account are UNCHANGED -- an explicit GH_CONFIG_DIR, a workspace id, a leads id (the refusal's positive control)", () => {
  withWrapperSandbox(({ workersDirectory, leadsDirectory, run }) => {
    const cases: [string, Record<string, string>, string][] = [
      ["an explicit GH_CONFIG_DIR, no workspace", { GH_CONFIG_DIR: "/somewhere/else" }, "/somewhere/else"],
      ["an explicit GH_CONFIG_DIR beats a workspace id", { GH_CONFIG_DIR: "/somewhere/else", HERDR_WORKSPACE_ID: "w9" }, "/somewhere/else"],
      ["an agent workspace", { HERDR_WORKSPACE_ID: "w9" }, `${workersDirectory}/gh`],
      ["a workspace on the leads list", { HERDR_WORKSPACE_ID: "w6" }, `${leadsDirectory}/gh`],
    ];
    for (const [what, environment, config] of cases) assertRouteNamesConfig(run, { what, env: environment, config });
  });
});
