// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- the wrapper is RUN here against a stub `gh-real` (`A11Y_GH_REAL`) and a stub minter (`A11Y_APP_NODE`/`A11Y_APP_TOKEN_SCRIPT`); the stub records every call it receives, so "GitHub was not asked" is read off a file the stub did not write, and no `gh` starts and nothing reaches the network.
/**
 * An installation token is refused `GET /user` with a 403, so the wrapper answers `api user` from the role's declared slug instead. `host-config.ts` resolves the project's checkout from `ATOMAUT_HOST` at import, so the host file is named before that module is imported.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { parseLine } from "../gh-ledger/parse-ledger.ts";
import { temporaryDirectory, temporaryDirectoryForFile } from "../lib/tmp-fixture.ts";

const SETUP = temporaryDirectoryForFile("gh-identity-791-setup-");
writeFileSync(join(SETUP, "host.json"), JSON.stringify({ projects: [{ id: "p", checkout: SETUP }], primary: "p" }));
process.env.ATOMAUT_HOST ??= join(SETUP, "host.json");
const { HostConfigRefusal, parseHostConfig, roleIdentity } = await import("../host/host-config.ts");
const { wrapperInputsOf } = await import("../plugins/host-place.ts");
const { renderWrapper } = await import("../../plugins/github/wrapper.ts");
const { SUPPORTED_SCHEMA } = await import("../project/project-config.ts");

const HOST = {
  schema: SUPPORTED_SCHEMA, home: "/home/h", binDir: "/home/h/bin", primary: "p", projects: [{ id: "p", checkout: "/home/h/p" }],
  gh: { workers: "/home/h/workers", leads: "/home/h/leads", leadsHeader: [], leadsWorkspaces: [] },
};
const parse = (extra: Record<string, unknown>) => parseHostConfig(JSON.stringify({ ...HOST, ...extra }), "host.json");
const refusalField = (extra: Record<string, unknown>) => {
  try { parse(extra); return "not refused"; } catch (error) { return error instanceof HostConfigRefusal ? error.field : `not a refusal: ${error}`; }
};
const APP = { mode: "github-apps", appId: "123456", keyPath: "/home/h/.config/agent-org/apps/a.pem" };
/**
 * The wrapper as the GitHub plugin renders it for a host.
 * @param host the host config, as parsed
 */
const renderedFor = (host: ReturnType<typeof parse>) => renderWrapper(wrapperInputsOf(host)) as string;

test("#791: `slug` is read when the role declares one and is simply absent when it does not", () => {
  const host = parse({ github: { identity: { workers: { ...APP, slug: "a11ign-workers" }, scheduler: APP } } });
  assert.deepEqual(roleIdentity(host, "workers"), { ...APP, slug: "a11ign-workers" });
  assert.deepEqual(roleIdentity(host, "scheduler"), APP, "no `slug` key at all, not an empty one: a declaration from before this reads as it did");
});

/** A declaration whose workers identity is `value`. */
const role = (value: unknown) => ({ github: { identity: { workers: value } } });

test("#791: a `slug` that is not one is refused BY FIELD NAME: the `[bot]` suffix, a path, a blank, a number; and one under `user-accounts`", () => {
  const named = (slug: unknown) => refusalField(role({ ...APP, slug }));
  assert.equal(named("a11ign-workers[bot]"), "github.identity.workers.slug", "the wrapper appends `[bot]`, so a written one would answer `x[bot][bot]`");
  assert.equal(named("a11ign/workers"), "github.identity.workers.slug");
  assert.equal(named(""), "github.identity.workers.slug");
  assert.equal(named(" a11ign "), "github.identity.workers.slug");
  assert.equal(named("-a11ign"), "github.identity.workers.slug");
  assert.equal(named(5267128), "github.identity.workers.slug");
  assert.equal(refusalField(role({ mode: "user-accounts", slug: "a11ign-workers" })), "github.identity.workers.slug", "a slug named under user-accounts would be ignored");
  assert.equal(named("a11ign-workers"), "not refused", "POSITIVE CONTROL: the valid form is not refused by any of the above");
});

test("#791: the rendered wrapper carries each role's slug beside its app, and an empty one for a role declared without", () => {
  const arms = renderedFor(parse({ github: { identity: { workers: { ...APP, slug: "a11ign-workers" }, managers: APP } } })).split("\n");
  assert.match(arms.find((arm) => arm.startsWith("    workers) app_id=")) ?? "", /app_slug='a11ign-workers' ;;$/);
  assert.match(arms.find((arm) => arm.startsWith("    managers) app_id=")) ?? "", /app_slug='' ;;$/);
});

/**
 * The wrapper RENDERED by the plugin, as the installed one is, from a host declaring an app (and a slug, unless the role's slug is null) per role.
 * @param slugs each role's slug, or null for a role declared without one
 */
function wrapperFor(slugs: Record<string, string | null>) {
  const identity = Object.fromEntries(["scheduler", "workers", "managers"].map((role) => [role, {
    ...APP, appId: `id-${role}`, keyPath: `/nonexistent-791/${role}.pem`, ...(slugs[role] === null ? {} : { slug: slugs[role] }),
  }]));
  const rendered = join(temporaryDirectoryForFile("gh-identity-791-wrapper-"), "gh");
  writeFileSync(rendered, renderedFor(parse({ github: { identity } })), { mode: 0o755 });
  return rendered;
}
const SLUGS = { scheduler: "a11ign-scheduler", workers: "a11ign-workers", managers: "a11ign-managers" };
const WRAPPER = wrapperFor(SLUGS);
const NO_SLUG = wrapperFor({ scheduler: null, workers: null, managers: null });

/**
 * A host: the two account directories, a stub `gh-real` that records its arguments and the token it was given, and a minter that fails when told to. The stub strips the `-i` the wrapper adds to an `api graphql` call to read the response head, so the call still reads as the caller's own argv; a call that reached the stub is told apart by what it printed and by the file it wrote.
 * @param wrapper the wrapper script to run, by default the one for the declared slugs
 */
function host(wrapper = WRAPPER) {
  const root = temporaryDirectory("gh-identity-791-host-");
  for (const [directory, login] of [["workers", "a11ign-ai-workers"], ["leads", "a11ign-ai-leads"]]) {
    mkdirSync(join(root, directory, "gh"), { recursive: true });
    writeFileSync(join(root, directory, "gh", "hosts.yml"), `github.com:\n    user: ${login}\n    oauth_token: not-a-token\n`);
  }
  writeFileSync(join(root, "leads", "workspaces.txt"), "# w6 ceo\nw6\n");
  const reached = join(root, "reached");
  const stub = join(root, "gh-real");
  writeFileSync(stub, ["#!/bin/sh",
    `args=$(printf '%s' "$*" | sed 's/^api graphql -i /api graphql /')`,
    `echo "token=\${GH_TOKEN:-none} args=$args" >> "${reached}"`,
    `echo "stub: token=\${GH_TOKEN:-none} args=$args"`, `exit \${STUB_STATUS:-0}`, ""].join("\n"), { mode: 0o755 });
  const minter = join(root, "mint.sh");
  writeFileSync(minter, ["cat > /dev/null", `[ -n "$MINT_FAIL" ] && { echo "$MINT_FAIL" >&2; exit 1; }`,
    `echo "$(( $(date +%s) + 3600 )) $MINT_TOKEN" > "$A11Y_APP_TOKEN_DIR/$1.token"`, `printf %s "$MINT_TOKEN"`, ""].join("\n"));
  const tokens = join(root, "tokens");
  mkdirSync(tokens, { recursive: true });
  const ledger = join(root, "workers", "gh", "gh-calls.tsv");
  const run = (extra: Record<string, string>, ...arguments_: string[]) => {
    const environment = {
      PATH: process.env.PATH ?? "", A11Y_GH_REAL: stub, A11Y_WORKERS_DIR: join(root, "workers"), A11Y_LEADS_DIR: join(root, "leads"),
      A11Y_GH_LEDGER_NOW: "2026-10-11T00:00:00Z", A11Y_GH_READ_CACHE: "off", A11Y_APP_ROLES: "scheduler workers managers", A11Y_APP_TOKEN_DIR: tokens,
      A11Y_APP_NODE: "sh", A11Y_APP_TOKEN_SCRIPT: minter, MINT_TOKEN: "ghs_minted", ...extra,
    };
    const spawned = spawnSync("sh", [wrapper, ...arguments_], { encoding: "utf8", env: environment, input: "" });
    return { status: spawned.status, stdout: spawned.stdout, stderr: spawned.stderr };
  };
  const seed = (role: string, token: string) => writeFileSync(join(tokens, `${role}.token`), `${Math.floor(Date.now() / 1000) + 3600} ${token}\n`);
  const calls = () => (existsSync(reached) ? readFileSync(reached, "utf8").split("\n").filter(Boolean) : []);
  const entries = () => (existsSync(ledger) ? readFileSync(ledger, "utf8").split("\n").filter(Boolean).map((line) => parseLine(line)) : []);
  return { root, run, seed, calls, entries };
}
const WORKER = { HERDR_WORKSPACE_ID: "w3" };

test("#791: a worker under the workers App asking `api user --jq .login` is answered `<slug>[bot]` and GitHub is not asked", () => {
  const rig = host();
  rig.seed("workers", "ghs_workers");
  const control = rig.run(WORKER, "pr", "list");
  assert.equal(control.stdout, "stub: token=ghs_workers args=pr list\n", "POSITIVE CONTROL: the stub is reachable, and the call went out under the App's token");
  assert.equal(rig.calls().length, 1);

  const answered = rig.run(WORKER, "api", "user", "--jq", ".login");
  assert.deepEqual([answered.status, answered.stdout, answered.stderr], [0, "a11ign-workers[bot]\n", ""]);
  assert.equal(rig.calls().length, 1, "the answer came from the declaration: the stub saw no second call");
  const [, line] = rig.entries();
  assert.deepEqual([line?.account, line?.resource, line?.command, line?.status], ["app:workers", "declared", "api user", 0],
    "the ledger names the App and records a call that spent no pool");
});

test("#791: every spelling the callers use is answered: bare is `{login}`, and `.login` through any of the five flag forms, `user` or `/user`", () => {
  const rig = host();
  rig.seed("workers", "ghs_workers");
  const bare = rig.run(WORKER, "api", "user");
  assert.deepEqual([bare.status, JSON.parse(bare.stdout)], [0, { login: "a11ign-workers[bot]" }], "bare `api user` is JSON, as gh prints it");
  for (const arguments_ of [["--jq", ".login"], ["-q", ".login"], ["--jq=.login"], ["-q.login"], ["-q=.login"]]) {
    for (const path of ["user", "/user"]) {
      assert.equal(rig.run(WORKER, "api", path, ...arguments_).stdout, "a11ign-workers[bot]\n", `api ${path} ${arguments_.join(" ")}`);
    }
  }
  assert.equal(rig.calls().length, 0, "not one of them reached the stub");
});

test("#791: each role is answered with ITS OWN App's login: the gate's scheduler, a worker, a manager and a spawned seat on the leads config", () => {
  const rig = host();
  for (const role of ["scheduler", "workers", "managers"]) rig.seed(role, `ghs_${role}`);
  const asked = (extra: Record<string, string>) => rig.run(extra, "api", "user", "--jq", ".login").stdout;
  assert.deepEqual([
    asked({ GH_CONFIG_DIR: join(rig.root, "workers", "gh") }), asked(WORKER), asked({ HERDR_WORKSPACE_ID: "w6" }),
    asked({ HERDR_WORKSPACE_ID: "w9", GH_CONFIG_DIR: join(rig.root, "leads", "gh") }), asked({ ...WORKER, ATOMAUT_GH_ROLE: "scheduler" }),
  ], ["a11ign-scheduler[bot]\n", "a11ign-workers[bot]\n", "a11ign-managers[bot]\n", "a11ign-managers[bot]\n", "a11ign-scheduler[bot]\n"]);
  assert.equal(rig.calls().length, 0);
});

test("#791: UNCHANGED: a role with an App and NO slug goes through to GitHub with the App's token, as before this row", () => {
  const rig = host(NO_SLUG);
  rig.seed("workers", "ghs_workers");
  const result = rig.run(WORKER, "api", "user", "--jq", ".login");
  assert.equal(result.stdout, "stub: token=ghs_workers args=api user --jq .login\n", "the wrapper has no login to give and does not guess one");
  assert.deepEqual(rig.calls(), ["token=ghs_workers args=api user --jq .login"]);
});

test("#791: UNCHANGED: a question this cannot answer exactly is sent through: another filter, a header, `-i`, a host, another endpoint, a write", () => {
  const rig = host();
  rig.seed("workers", "ghs_workers");
  const sent = [
    ["api", "user", "--jq", ".id"], ["api", "user", "--jq", ".login", "-i"], ["api", "user", "-i"], ["api", "user", "-H", "Accept: x"],
    ["api", "user", "--hostname", "ghe.example"], ["api", "user", "--jq", ".login,.id"], ["api", "user", "--method", "PATCH"],
    ["api", "users/someone"], ["api", "user/emails"], ["api", "repos/a/b", "--jq", ".login"], ["api", "graphql", "-f", "query={viewer{login}}"], ["pr", "view", "user"],
  ];
  for (const arguments_ of sent) {
    const result = rig.run(WORKER, ...arguments_);
    assert.equal(result.stdout, `stub: token=ghs_workers args=${arguments_.join(" ")}\n`, `${arguments_.join(" ")} must reach GitHub as given`);
  }
  assert.equal(rig.calls().length, sent.length, "every one of them reached the stub exactly once");
});

test("#791: UNCHANGED: an explicit GH_TOKEN, a role with no App, and a mint that failed are each the account's own `api user`", () => {
  const rig = host();
  rig.seed("workers", "ghs_workers");
  const ask = ["api", "user", "--jq", ".login"];
  const explicit = rig.run({ ...WORKER, GH_TOKEN: "ghp_person" }, ...ask);
  assert.equal(explicit.stdout, "stub: token=ghp_person args=api user --jq .login\n", "a caller that named a credential is not answered for");
  const noApp = rig.run({ ...WORKER, A11Y_APP_ROLES: "" }, ...ask);
  assert.equal(noApp.stdout, "stub: token=none args=api user --jq .login\n", "a host declaring no App is routed exactly as before");
  const only = rig.run({ ...WORKER, A11Y_APP_ROLES: "scheduler" }, ...ask);
  assert.equal(only.stdout, "stub: token=none args=api user --jq .login\n", "a role the host declares no App for");

  const failing = host();
  const fell = failing.run({ ...WORKER, MINT_FAIL: "app token: key: cannot be read" }, ...ask);
  assert.equal(fell.stdout, "stub: token=none args=api user --jq .login\n",
    "the call is the account's (the mint failed), so its login is what GitHub says, and the App's is NOT claimed");
  assert.equal(failing.calls().length, 1);
  assert.equal(rig.calls().length, 3);
});
