// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- the wrapper is RUN here against a stub `gh-real` (`A11Y_GH_REAL`) and a stub minter (`A11Y_APP_NODE`/`A11Y_APP_TOKEN_SCRIPT`); the GitHub API is a recorder handed to `mintInstallationToken`, so no `gh` starts and nothing reaches the network or any account's config.
import { test } from "node:test";
import { createVerify, generateKeyPairSync } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { WrapperInputs } from "../../src/plugins/contracts/code-host.ts";
import { parseLine } from "../../src/gh-ledger/parse-ledger.ts";
import { temporaryDirectory, temporaryDirectoryForFile } from "../../src/lib/tmp-fixture.ts";
import { AppTokenFailure, REFRESH_MARGIN_SECONDS, appJwt, appToken, formatTokenFile, installationGrant, mintInstallationToken, parseTokenFile, permissionsMain, tokenPath, rateLimitedUntilIn } from "./app-token.ts";
import type { AnswerRun, AppIdentity, FakeGithubOptions, Fetch, GhHostRoot, InstallationFakeOptions, RecordedCall } from "./app-token.types.ts";
import { createWrapper, wrapperRoles } from "./wrapper.ts";
import { errorsDuring, stdoutDuring } from "./output-capture.test.support.ts";
import { refusalKind } from "../../src/gh-ledger/retry-queue.ts";
import assert from "node:assert/strict";

const { privateKey, publicKey } = generateKeyPairSync("rsa", {
  modulusLength: 2048, privateKeyEncoding: { type: "pkcs1", format: "pem" }, publicKeyEncoding: { type: "spki", format: "pem" },
});
const APP: AppIdentity = { appId: "123456", keyPath: "/keys/scheduler.pem" };
const NOW = 1_800_000_000;
const HOUR = 3600;
const expiresAtOf = (secondsFromNow: number) => new Date((NOW + secondsFromNow) * 1000).toISOString();

const unreadable = () => { throw new Error("EACCES"); };

/** What a mint with `privateKey` leaves: "minted", or the message of its failure and the cause it carries. */
async function mintOutcome(privateKey: string): Promise<string> {
  try {
    await mintInstallationToken({ app: APP, privateKey, fetch: fakeGithub().fetch, now: NOW });
    return "minted";
  } catch (error) {
    return (error as Error).message + String((error as Error).cause);
  }
}

async function stageOf(run: AnswerRun): Promise<string> {
  try {
    await run();
    return "no failure";
  } catch (error: unknown) {
    return error instanceof AppTokenFailure ? error.stage : "wrong error";
  }
}

/**
 * A GitHub that answers the two calls a mint makes and records them.
 * @param options what the fake answers
 * @param options.installations what `GET /app/installations` lists
 * @param options.tokenStatus the status of the token call
 * @param options.token the token the call returns
 * @param options.lifetime how many seconds the token lives
 * @param options.reject whether the call fails with a network error
 */
function fakeGithub(options: FakeGithubOptions = {}) {
  const calls: RecordedCall[] = [];
  const fetch: Fetch = async (url, init) => {
    calls.push({ url, method: init.method, authorization: init.headers.authorization });
    if (options.reject) throw new Error("ECONNRESET");
    if (init.method === "GET") return reply(200, (options.installations ?? [42]).map((id) => ({ id })));
    return reply(options.tokenStatus ?? 201, { token: options.token ?? "ghs_minted", expires_at: expiresAtOf(options.lifetime ?? HOUR) });
  };
  return { fetch, calls };
}

function reply(status: number, body: unknown) {
  return { status, text: async () => JSON.stringify(body) };
}

test("#4900: the app's JWT is RS256, issued by the app id, lives under ten minutes and verifies against its public key", () => {
  const jwt = appJwt({ appId: APP.appId, privateKey, now: NOW });
  const [header, claims, signature] = jwt.split(".", 3);
  assert.deepEqual(JSON.parse(Buffer.from(header, "base64url").toString()), { alg: "RS256", typ: "JWT" });
  const body = JSON.parse(Buffer.from(claims, "base64url").toString());
  assert.equal(body.iss, "123456");
  assert.ok(body.exp - body.iat <= 600, `GitHub refuses a JWT living past ten minutes; this one lives ${body.exp - body.iat}s`);
  assert.ok(body.iat < NOW && body.exp > NOW, "iat is backdated for clock skew and exp is ahead");
  const verified = createVerify("RSA-SHA256").update(`${header}.${claims}`).verify(publicKey, Buffer.from(signature, "base64url"));
  assert.equal(verified, true, "POSITIVE CONTROL: a signature that does not verify would make every other assertion about the JWT vacuous");
});

test("#4900: minting trades the JWT for an installation token: the only installation is discovered, the token and its expiry come back", async () => {
  const api = fakeGithub({ installations: [42], token: "ghs_abc" });
  const minted = await mintInstallationToken({ app: APP, privateKey, fetch: api.fetch, now: NOW });
  assert.deepEqual(minted, { token: "ghs_abc", expiresAt: NOW + HOUR });
  assert.deepEqual(api.calls.map((c) => `${c.method} ${new URL(c.url).pathname}`), ["GET /app/installations", "POST /app/installations/42/access_tokens"]);
  assert.ok(api.calls.every((c) => c.authorization.startsWith("Bearer ") && c.authorization.split(".").length === 3), "both calls carry the app JWT");
});

test("#4900: a declared installation id skips discovery; two installations and none are refused naming `installationId`", async () => {
  const declared = fakeGithub();
  await mintInstallationToken({ app: { ...APP, installationId: "77" }, privateKey, fetch: declared.fetch, now: NOW });
  assert.deepEqual(declared.calls.map((c) => new URL(c.url).pathname), ["/app/installations/77/access_tokens"]);
  for (const installations of [[1, 2], []]) {
    await assert.rejects(mintInstallationToken({ app: APP, privateKey, fetch: fakeGithub({ installations }).fetch, now: NOW }),
      (error: unknown) => error instanceof AppTokenFailure && error.stage === "installation" && /installationId/.test(error.message));
  }
});

test("#4900: every failure names its stage and none puts a token or key byte in the message", async () => {
  assert.equal(await stageOf(() => mintInstallationToken({ app: APP, privateKey: "not a key", fetch: fakeGithub().fetch, now: NOW })), "key");
  assert.equal(await stageOf(() => mintInstallationToken({ app: APP, privateKey, fetch: fakeGithub({ tokenStatus: 403 }).fetch, now: NOW })), "token");
  assert.equal(await stageOf(() => mintInstallationToken({ app: APP, privateKey, fetch: fakeGithub({ reject: true }).fetch, now: NOW })), "installation");
  const refused = await mintOutcome("-----BEGIN RSA PRIVATE KEY-----\nSECRET");
  assert.ok(!refused.includes("SECRET"), "the key's bytes are not in what a failure says");
});

test("#4900: a cached token with more than the margin left is served without a mint; with less it is replaced; both are the file's bytes", async () => {
  const directory = temporaryDirectory("app-token-4900-");
  const api = fakeGithub({ token: "ghs_fresh" });
  const dependencies = { now: () => NOW, fetch: api.fetch, readKey: () => privateKey };
  const first = await appToken({ role: "scheduler", app: APP, cacheDirectory: directory, dependencies: dependencies });
  assert.deepEqual([first.source, first.token], ["minted", "ghs_fresh"]);
  assert.equal(api.calls.length, 2, "POSITIVE CONTROL: the first call minted (discovery + token)");
  assert.equal(statSync(tokenPath(directory, "scheduler")).mode & 0o777, 0o600, "the token file is private");
  assert.equal(statSync(directory).mode & 0o777, 0o700, "and so is its directory");

  const again = await appToken({ role: "scheduler", app: APP, cacheDirectory: directory, dependencies: { ...dependencies, now: () => NOW + HOUR - REFRESH_MARGIN_SECONDS - 1 } });
  assert.deepEqual([again.source, again.token], ["cache", "ghs_fresh"]);
  assert.equal(api.calls.length, 2, "no call was made for a token with more than the margin left");

  const refreshed = await appToken({ role: "scheduler", app: APP, cacheDirectory: directory, dependencies: { ...dependencies, now: () => NOW + HOUR - REFRESH_MARGIN_SECONDS } });
  assert.equal(refreshed.source, "minted", "at the margin the token is replaced BEFORE it expires, not after");
  assert.equal(api.calls.length, 4);
});

test("#4900: a torn, foreign or absent cache file is a miss and never a token; one role's refresh does not touch another's file", async () => {
  assert.equal(parseTokenFile(formatTokenFile({ token: "ghs_x", expiresAt: 5 }))?.token, "ghs_x");
  for (const text of ["", "garbage", "123", "abc ghs_x\n", "123 ghs_x extra\n"]) assert.equal(parseTokenFile(text), null, JSON.stringify(text));
  const directory = temporaryDirectory("app-token-4900-");
  writeFileSync(tokenPath(directory, "workers"), formatTokenFile({ token: "ghs_workers", expiresAt: NOW + HOUR }));
  writeFileSync(tokenPath(directory, "scheduler"), "torn");
  const api = fakeGithub({ token: "ghs_sched" });
  const got = await appToken({ role: "scheduler", app: APP, cacheDirectory: directory, dependencies: { now: () => NOW, fetch: api.fetch, readKey: () => privateKey } });
  assert.equal(got.source, "minted");
  assert.equal(readFileSync(tokenPath(directory, "workers"), "utf8"), `${NOW + HOUR} ghs_workers\n`, "the other role's file is untouched");
});

test("#4900: an unreadable key is a failure at the `key` stage, and nothing is written", async () => {
  const directory = temporaryDirectory("app-token-4900-");
  await assert.rejects(appToken({ role: "scheduler", app: APP, cacheDirectory: directory, dependencies: { now: () => NOW, fetch: fakeGithub().fetch, readKey: unreadable } }),
    (error: unknown) => error instanceof AppTokenFailure && error.stage === "key" && error.message.includes(APP.keyPath));
  assert.equal(existsSync(tokenPath(directory, "scheduler")), false);
});

/** The roles, in the order the wrapper lists them. */
const ROLES = ["scheduler", "workers", "managers", "reviewer"];
/** A host whose tool is not installed (`tool` undefined), so the programs are found under the primary project's `packages/agent-org`, and whose state directory is undeclared. */
const PLACE = { binDir: "/home/h/bin", tool: undefined, checkout: "/home/h/p", stateEntry: (name: string) => `/home/h/.cache/atomaut/${name}` };
const inputsFor = (identity: Record<string, unknown>, place: WrapperInputs["place"] = PLACE): WrapperInputs => ({
  place, accounts: { workers: "/home/h/workers", leads: "/home/h/leads" },
  identity: Object.fromEntries(ROLES.map((role) => [role, identity[role] ?? { mode: "user-accounts" }])) as WrapperInputs["identity"],
});
const wrapper = createWrapper({ exec: () => ({ status: null, stdout: "", stderr: "no program" }), readFile: (path) => readFileSync(path, "utf8"), env: {} });
/**
 * The wrapper as the plugin renders it for a host that declares `identity`.
 * @param identity the identity each role declares, keyed by role
 * @param place where the host keeps its programs and state, when it is not the default
 */
const textFor = (identity: Record<string, unknown>, place?: WrapperInputs["place"]): string => wrapper.file(inputsFor(identity, place)).expected as string;
const SCHEDULER_APP = { mode: "github-apps", appId: "123456", keyPath: "/home/h/.config/agent-org/apps/a11ign-scheduler.pem" };

test("#4900: the shipped wrapper renders with the host's values, and `APP_ROLES` lists exactly the app-backed roles", () => {
  const none = textFor({});
  assert.match(none, /^APP_ROLES=\$\{A11Y_APP_ROLES-\}$/m, "no app declared: the wrapper takes none of the new paths");
  assert.equal(none.includes("@@"), false, "every placeholder the wrapper carries has a value");
  const some = textFor({ managers: SCHEDULER_APP, scheduler: SCHEDULER_APP });
  assert.deepEqual(wrapperRoles(some), ["scheduler", "managers"]);
  assert.match(some, /^  app_dir=\$\{A11Y_APP_TOKEN_DIR:-\/home\/h\/\.cache\/atomaut\/app-tokens\}$/m, "undeclared stateDir: the directory the units have always used");
  assert.match(some, /^  app_script=\$\{A11Y_APP_TOKEN_SCRIPT:-\/home\/h\/p\/packages\/agent-org\/plugins\/github\/app-token\.ts\}$/m, "the minter is the plugin's, under the primary project's tool");
  const installed = textFor({}, { binDir: "/home/h/bin", tool: "/home/h/agent-org", checkout: "/home/h/p", stateEntry: (name) => `/home/h/state/${name}` });
  assert.match(installed, /app_dir=\$\{A11Y_APP_TOKEN_DIR:-\/home\/h\/state\/app-tokens\}/);
  assert.match(installed, /app_script=\$\{A11Y_APP_TOKEN_SCRIPT:-\/home\/h\/agent-org\/plugins\/github\/app-token\.ts\}/);
});

/**
 * The wrapper is rendered by the plugin, so the table the minter is handed is the one the installed wrapper would carry.
 * @param identity the app each role declares, keyed by role
 */
const wrapperFor = (identity: Record<string, unknown>) => {
  const rendered = join(temporaryDirectoryForFile("app-token-4900-wrapper-"), "gh");
  writeFileSync(rendered, textFor(identity), { mode: 0o755 });
  return rendered;
};
const THREE_APPS = Object.fromEntries(["scheduler", "workers", "managers"].map((role) => [role, {
  mode: "github-apps", appId: `id-${role}`, keyPath: `/nonexistent-4900/${role}.pem`, ...(role === "workers" ? { installationId: "777" } : {}),
}]));
const WRAPPER = wrapperFor(THREE_APPS);
const LEDGER_NOW = "2026-10-10T22:00:00Z";
const nowSeconds = () => Math.floor(Date.now() / 1000);

/**
 * A host with the given app tokens seeded, as `[role, token]` pairs.
 * @param seeds the `[role, token]` pairs to seed
 */
function seededHost(...seeds: [string, string][]) {
  const ghHost = host();
  for (const [role, token] of seeds) ghHost.seed(role, token);
  return ghHost;
}

/**
 * A host: two account directories (workers, leads) with a `hosts.yml` each, a stub `gh-real`, and a stub minter that counts its runs.
 * @param wrapper the wrapper script the host runs, by default the rendered one
 */
function host(wrapper = WRAPPER) {
  const root = temporaryDirectory("app-token-4900-host-");
  for (const [directory, login] of [["workers", "a11ign-ai-workers"], ["leads", "a11ign-ai-leads"]]) {
    mkdirSync(join(root, directory, "gh"), { recursive: true });
    writeFileSync(join(root, directory, "gh", "hosts.yml"), `github.com:\n    user: ${login}\n    oauth_token: not-a-token\n`);
  }
  writeFileSync(join(root, "leads", "workspaces.txt"), "# w6 ceo\nw6\n");
  const stub = join(root, "gh-real");
  writeFileSync(stub, ["#!/bin/sh", `echo "token=\${GH_TOKEN:-none} args=$*"`, String.raw`[ -n "$STUB_STDIN" ] && printf 'stdin=%s\n' "$(cat)"`, `exit \${STUB_STATUS:-0}`, ""].join("\n"), { mode: 0o755 });
  const minter = join(root, "mint.sh");
  const count = join(root, "mint-count");
  writeFileSync(minter, [
    `echo run >> "${count}"`, "cat > /dev/null",
    `echo "$A11Y_APP_ID|$A11Y_APP_KEY_PATH|$A11Y_APP_INSTALLATION_ID|$1" > "${join(root, "handed")}"`,
    `[ -n "$MINT_FAIL" ] && { echo "$MINT_FAIL" >&2; exit 1; }`,
    `echo "$(( $(date +%s) + 3600 )) $MINT_TOKEN" > "$A11Y_APP_TOKEN_DIR/$1.token"`,
    `printf %s "$MINT_TOKEN"`, ""].join("\n"));
  const tokens = join(root, "tokens");
  const ledger = join(root, "workers", "gh", "gh-calls.tsv");
  const run = (extra: Record<string, string>, ...arguments_: string[]) => {
    const environment = {
      PATH: process.env.PATH ?? "", A11Y_GH_REAL: stub, A11Y_WORKERS_DIR: join(root, "workers"), A11Y_LEADS_DIR: join(root, "leads"),
      A11Y_GH_LEDGER_NOW: LEDGER_NOW, A11Y_GH_READ_CACHE: "off", A11Y_APP_ROLES: "scheduler workers managers", A11Y_APP_TOKEN_DIR: tokens,
      A11Y_APP_NODE: "sh", A11Y_APP_TOKEN_SCRIPT: minter, MINT_TOKEN: "ghs_minted", ...extra,
    };
    const spawned = spawnSync("sh", [wrapper, ...arguments_], { encoding: "utf8", env: environment, input: "" });
    return { status: spawned.status, stdout: spawned.stdout, stderr: spawned.stderr };
  };
  const handed = () => readFileSync(join(root, "handed"), "utf8").trim();
  const seed = (role: string, token: string, secondsLeft = HOUR) => {
    mkdirSync(tokens, { recursive: true });
    writeFileSync(join(tokens, `${role}.token`), `${nowSeconds() + secondsLeft} ${token}\n`);
  };
  const mints = () => (existsSync(count) ? readFileSync(count, "utf8").split("\n").filter(Boolean).length : 0);
  const lines = () => (existsSync(ledger) ? readFileSync(ledger, "utf8").split("\n").filter(Boolean) : []);
  return { root, tokens, run, seed, mints, lines, ledger, handed };
}
const tokenOf = (stdout: string) => /^token=(\S+)/.exec(stdout)?.[1];
const WORKERS_CFG = (h: GhHostRoot) => join(h.root, "workers", "gh");
const LEADS_CFG = (h: GhHostRoot) => join(h.root, "leads", "gh");

test("#4900: ROUTING BY ROLE: no workspace is the scheduler, a workspace is a worker, the leads list is a manager, each on its own app's token", () => {
  const ghHost = host();
  ghHost.seed("scheduler", "ghs_scheduler"); ghHost.seed("workers", "ghs_workers"); ghHost.seed("managers", "ghs_managers");
  const gate = ghHost.run({ GH_CONFIG_DIR: WORKERS_CFG(ghHost) }, "pr", "list");
  const worker = ghHost.run({ HERDR_WORKSPACE_ID: "w3" }, "pr", "list");
  const manager = ghHost.run({ HERDR_WORKSPACE_ID: "w6" }, "pr", "list", "--json", "number", "--limit", "30");
  const spawned = ghHost.run({ HERDR_WORKSPACE_ID: "w9", GH_CONFIG_DIR: LEADS_CFG(ghHost) }, "pr", "list", "--json", "number", "--limit", "30");
  assert.deepEqual([gate, worker, manager, spawned].map((r) => tokenOf(r.stdout)), ["ghs_scheduler", "ghs_workers", "ghs_managers", "ghs_managers"]);
  assert.equal(ghHost.mints(), 0, "every token was served from the file: no process was started");
});

/**
 * A third config directory standing for the reviewer's own (`/home/agent/reviewer/gh`): its account is `a11ign-bot`, its ledger is its own.
 * @param ghHost the test host
 * @param ghHost.root the directory that holds the reviewer's directory
 */
function reviewerConfig(ghHost: GhHostRoot) {
  const directory = join(ghHost.root, "reviewer", "gh");
  mkdirSync(directory, { recursive: true });
  writeFileSync(join(directory, "hosts.yml"), "github.com:\n    user: a11ign-bot\n    oauth_token: not-a-token\n");
  return directory;
}

test("#817: an explicit GH_CONFIG_DIR that is neither the workers' nor the leads' gets NO app: a reviewer acts as its own account", () => {
  const ghHost = host();
  ghHost.seed("workers", "ghs_workers"); ghHost.seed("managers", "ghs_managers");
  const reviewer = reviewerConfig(ghHost);
  const asWorkers = ghHost.run({ HERDR_WORKSPACE_ID: "w3", GH_CONFIG_DIR: WORKERS_CFG(ghHost) }, "pr", "view");
  const asLeads = ghHost.run({ HERDR_WORKSPACE_ID: "w3", GH_CONFIG_DIR: LEADS_CFG(ghHost) }, "pr", "view");
  const asReviewer = ghHost.run({ HERDR_WORKSPACE_ID: "w3", GH_CONFIG_DIR: reviewer }, "pr", "view");
  assert.deepEqual([asWorkers, asLeads].map((r) => tokenOf(r.stdout)), ["ghs_workers", "ghs_managers"],
    "POSITIVE CONTROL: the two directories the wrapper names still get their app, so the third's `none` is the rule and not a dead app");
  assert.equal(tokenOf(asReviewer.stdout), "none", "a reviewer given the workers' token is the author of the PR it reviews, and GitHub refuses its approval");
  assert.equal(ghHost.mints(), 0, "no process was started for any of the three");
  const reviewerLines = readFileSync(join(reviewer, "gh-calls.tsv"), "utf8").split("\n").filter(Boolean);
  assert.deepEqual(reviewerLines.map((line) => parseLine(line)?.account), ["a11ign-bot"], "the ledger names the account the call went out as, and no `app:` role");
});

test("#817: `ATOMAUT_GH_ROLE` still wins over a config of its own, and a unit's own config with no workspace is no app either", () => {
  const ghHost = seededHost(["scheduler", "ghs_scheduler"], ["workers", "ghs_workers"]);
  const own = reviewerConfig(ghHost);
  assert.equal(tokenOf(ghHost.run({ HERDR_WORKSPACE_ID: "w3", GH_CONFIG_DIR: own, ATOMAUT_GH_ROLE: "scheduler" }, "pr", "list").stdout), "ghs_scheduler",
    "a caller that declares its role is not second-guessed by its directory");
  assert.equal(tokenOf(ghHost.run({ GH_CONFIG_DIR: own }, "pr", "list").stdout), "none", "no workspace and a directory of its own: the account the directory names");
  const workersDirectory = WORKERS_CFG(ghHost);
  assert.equal(tokenOf(ghHost.run({ GH_CONFIG_DIR: workersDirectory }, "pr", "list").stdout), "ghs_scheduler", "no workspace and the workers' directory is still the scheduler");
});

test("#4900: a role a caller declares (`ATOMAUT_GH_ROLE`) outranks the workspace, and an unknown value is ignored", () => {
  const ghHost = host();
  ghHost.seed("scheduler", "ghs_scheduler"); ghHost.seed("workers", "ghs_workers");
  assert.equal(tokenOf(ghHost.run({ HERDR_WORKSPACE_ID: "w3", ATOMAUT_GH_ROLE: "scheduler" }, "pr", "list").stdout), "ghs_scheduler");
  assert.equal(tokenOf(ghHost.run({ HERDR_WORKSPACE_ID: "w3", ATOMAUT_GH_ROLE: "root" }, "pr", "list").stdout), "ghs_workers");
});

test("#4900: THE DEFAULT IS TODAY'S: no app roles, or a role without one, reaches `gh-real` with no token and the account in the ledger", () => {
  const ghHost = host();
  ghHost.seed("scheduler", "ghs_scheduler"); ghHost.seed("workers", "ghs_workers");
  const off = ghHost.run({ A11Y_APP_ROLES: "", HERDR_WORKSPACE_ID: "w3" }, "pr", "list");
  assert.equal(off.stdout, "token=none args=pr list\n", "POSITIVE CONTROL: the stub ran, and it saw no token");
  const mixed = ghHost.run({ A11Y_APP_ROLES: "scheduler", HERDR_WORKSPACE_ID: "w3" }, "pr", "list");
  assert.equal(tokenOf(mixed.stdout), "none", "the per-role mix: workers stays on its account while the scheduler is on an app");
  assert.deepEqual(ghHost.lines().map((line) => parseLine(line)?.account), ["a11ign-ai-workers", "a11ign-ai-workers"]);
  assert.equal(ghHost.mints(), 0);
});

test("#4900: an explicit GH_TOKEN or GITHUB_TOKEN is not re-routed, and the ledger names the app for a call made as one", () => {
  const ghHost = host();
  ghHost.seed("workers", "ghs_workers");
  assert.equal(tokenOf(ghHost.run({ HERDR_WORKSPACE_ID: "w3", GH_TOKEN: "ghp_explicit" }, "pr", "list").stdout), "ghp_explicit");
  assert.equal(tokenOf(ghHost.run({ HERDR_WORKSPACE_ID: "w3", GITHUB_TOKEN: "ghp_other" }, "pr", "list").stdout), "none", "GITHUB_TOKEN is the runner's: gh-real reads it, the wrapper stays out");
  ghHost.run({ HERDR_WORKSPACE_ID: "w3" }, "pr", "list");
  assert.equal(parseLine(ghHost.lines()[2])?.account, "app:workers", "the pool is charged to the app that spent it");
});

test("#4900: a stale token (under the margin) is replaced by ONE mint and the next call is served from the file", () => {
  const ghHost = host();
  ghHost.seed("workers", "ghs_old", REFRESH_MARGIN_SECONDS - 1);
  const first = ghHost.run({ HERDR_WORKSPACE_ID: "w3", MINT_TOKEN: "ghs_new" }, "pr", "list");
  const second = ghHost.run({ HERDR_WORKSPACE_ID: "w3", MINT_TOKEN: "ghs_never" }, "pr", "list");
  assert.deepEqual([tokenOf(first.stdout), tokenOf(second.stdout), ghHost.mints()], ["ghs_new", "ghs_new", 1]);
});

test("#4900: FALLBACK: a mint that fails sends the call through as the account, leaves ONE incident line, and is not retried inside the window", () => {
  const ghHost = host();
  const fail = { HERDR_WORKSPACE_ID: "w3", MINT_FAIL: "app token: key: /keys/w.pem cannot be read" };
  const first = ghHost.run({ ...fail, STUB_STATUS: "0" }, "pr", "list");
  assert.deepEqual([first.status, tokenOf(first.stdout)], [0, "none"], "the call went through, as today's account");
  assert.equal(first.stderr, "", "the minter's complaint is not the caller's stderr");
  const incidents = ghHost.lines().map((line) => parseLine(line)).filter((entry) => entry?.resource === "incident");
  assert.equal(incidents.length, 1, "one incident");
  assert.deepEqual([incidents[0]?.status, incidents[0]?.command], [1, "app-token workers"]);
  assert.match(incidents[0]?.caller ?? "", /cannot be read/, "the stage and reason are on the line");
  assert.ok(!existsSync(join(ghHost.tokens, "workers.token")), "no token file came of it");
  const calls = ghHost.lines().map((line) => parseLine(line)).filter((entry) => entry !== null && entry.resource !== "incident");
  assert.deepEqual(calls.map((entry) => entry?.account), ["a11ign-ai-workers"], "the call that fell back is charged to the account it spent, not to an app that never answered");

  ghHost.run(fail, "pr", "list");
  assert.deepEqual([ghHost.mints(), ghHost.lines().filter((line) => line.includes("\tincident\t")).length], [1, 1], "inside the window: no second mint, no second incident");

  writeFileSync(join(ghHost.tokens, "workers.failed"), `${nowSeconds() - 61}\n`);
  ghHost.run(fail, "pr", "list");
  assert.deepEqual([ghHost.mints(), ghHost.lines().filter((line) => line.includes("\tincident\t")).length], [2, 2], "after the window the role is asked again");
});

test("#1347 (switch on by #1399): a reviewer whose App token cannot be minted is REFUSED: nothing is sent, the reason is on stderr; another role still falls back", () => {
  const reviewerApp = { mode: "github-apps", appId: "id-reviewer", keyPath: "/nonexistent-4900/reviewer.pem" };
  const ghHost = host(wrapperFor({ ...THREE_APPS, reviewer: reviewerApp }));
  const roles = "scheduler workers managers reviewer";
  const cause = "app token: key: /keys/reviewer.pem cannot be read";
  const reviewerDirectory = reviewerConfig(ghHost);
  const asReviewer = { ATOMAUT_GH_ROLE: "reviewer", GH_CONFIG_DIR: reviewerDirectory, A11Y_APP_ROLES: roles, MINT_FAIL: cause, TMPDIR: ghHost.root, ATOMAUT_REVIEWER_REFUSAL: "1" };
  const refused = ghHost.run(asReviewer, "pr", "review", "42", "--approve");
  assert.deepEqual([refused.status, refused.stdout], [1, ""], "REFUSED: non-zero, and the stub that would have sent the call never ran");
  assert.match(refused.stderr, /^gh: refused: the reviewer call is NOT sent as the account\. app-token reviewer failed for App id-reviewer: app token: key: \/keys\/reviewer\.pem cannot be read \(exit 1\)\n$/,
    "the stderr line names the role, the App and the mint failure");
  assert.equal(ghHost.mints(), 1, "the minter was asked once");
  const reviewerLedger = readFileSync(join(reviewerDirectory, "gh-calls.tsv"), "utf8").split("\n").filter(Boolean).map((line) => parseLine(line));
  assert.ok(reviewerLedger.some((entry) => entry?.resource === "incident" && /cannot be read \(exit 1\)$/.test(entry.caller ?? "")), "the incident is on the reviewer's ledger as well as on stderr");

  const again = ghHost.run(asReviewer, "pr", "review", "42", "--approve");
  assert.deepEqual([again.status, again.stdout], [1, ""], "inside the 60-second window the reviewer is still refused, with no second mint");
  assert.match(again.stderr, /cannot be read \(exit 1\)\n$/, "the reason is kept for the window too");
  assert.equal(ghHost.mints(), 1);

  const fallback = ghHost.run({ HERDR_WORKSPACE_ID: "w3", MINT_FAIL: cause }, "pr", "list");
  assert.deepEqual([fallback.status, tokenOf(fallback.stdout), fallback.stderr], [0, "none", ""],
    "POSITIVE CONTROL: the same failure for a worker still goes through as the account, so the refusal is the reviewer's and not a dead wrapper");
});

test("#4900: the call's status and stdin are the caller's own through an app, and the minter never sees the stdin", () => {
  const ghHost = host();
  const spawnWithStdin = spawnSync("sh", [WRAPPER, "issue", "create", "--body-file", "-"], {
    encoding: "utf8", input: "the body\n",
    env: { PATH: process.env.PATH ?? "", A11Y_GH_REAL: join(ghHost.root, "gh-real"), A11Y_WORKERS_DIR: join(ghHost.root, "workers"), A11Y_LEADS_DIR: join(ghHost.root, "leads"),
      A11Y_GH_READ_CACHE: "off", A11Y_APP_ROLES: "workers", A11Y_APP_TOKEN_DIR: ghHost.tokens, A11Y_APP_NODE: "sh", A11Y_APP_TOKEN_SCRIPT: join(ghHost.root, "mint.sh"),
      MINT_TOKEN: "ghs_minted", HERDR_WORKSPACE_ID: "w3", STUB_STDIN: "1", STUB_STATUS: "7" },
  });
  assert.equal(spawnWithStdin.status, 7, "gh-real's own status");
  assert.match(spawnWithStdin.stdout, /^token=ghs_minted args=issue create --body-file -\nstdin=the body\n$/, "the mint ran (it consumes its stdin) and the body still arrived");
  assert.equal(ghHost.mints(), 1, "POSITIVE CONTROL: the minter did run, so its `cat` had a stdin to take");
});

test("#4900: the minter is handed the role's declared app, quoted for `sh`: an id, a key path with a space and a quote, and an installation", () => {
  const awkward = "/home/h/it's here/workers.pem";
  const ghHost = host(wrapperFor({ ...THREE_APPS, workers: { mode: "github-apps", appId: "4242", keyPath: awkward, installationId: "99" } }));
  ghHost.run({ HERDR_WORKSPACE_ID: "w3" }, "pr", "list");
  assert.equal(ghHost.handed(), `4242|${awkward}|99|workers`);
  ghHost.run({ HERDR_WORKSPACE_ID: "w6", GH_CONFIG_DIR: "" }, "pr", "list", "--json", "number", "--limit", "30");
  assert.equal(ghHost.handed(), "id-managers|/nonexistent-4900/managers.pem||managers", "the other role's app, and no installation when none is declared");
});

test("#4900: the REAL minter, run by the wrapper from a directory in no project: a missing key falls back and says `key` on the incident line", () => {
  const ghHost = host();
  const call = ghHost.run({ A11Y_APP_NODE: process.execPath, A11Y_APP_TOKEN_SCRIPT: fileURLToPath(new URL("./app-token.ts", import.meta.url)),
    HERDR_WORKSPACE_ID: "w3", TMPDIR: ghHost.root }, "pr", "list");
  assert.deepEqual([call.status, tokenOf(call.stdout)], [0, "none"]);
  const incident = ghHost.lines().map((line) => parseLine(line)).find((entry) => entry?.resource === "incident");
  assert.match(incident?.caller ?? "", /app token: key: \/nonexistent-4900\/workers\.pem cannot be read/, "the minter ran, read the app the wrapper handed it and named the stage");
});

/**
 * A GitHub that answers `GET /app/installations` (the list) and `GET /app/installations/{id}` (the installation), and records every call, so a test can see that no token was asked for.
 * @param options what the fake answers
 * @param options.installations the ids `GET /app/installations` lists
 * @param options.permissions the installation's grant
 * @param options.status the reply status of the installation read
 */
function githubWithInstallation(options: InstallationFakeOptions = {}) {
  const calls: RecordedCall[] = [];
  const fetch: Fetch = async (url, init) => {
    calls.push({ url, method: init.method, authorization: init.headers.authorization });
    const path = new URL(url).pathname;
    if (path === "/app/installations") return reply(200, (options.installations ?? [42]).map((id) => ({ id })));
    if (path.startsWith("/app/installations/") && !path.endsWith("/access_tokens")) {
      return reply(options.status ?? 200, { id: 42, app_slug: "a11ign-reviewer", html_url: "https://github.com/organizations/a11ign/settings/installations/42", permissions: options.permissions ?? { contents: "read", statuses: "write" } });
    }
    throw new Error(`unexpected ${init.method} ${url}`);
  };
  return { fetch, calls };
}

test("A11-172: the installation's permissions are read with the App's JWT, by a GET that mints no token, and the declared installation is read without listing", async () => {
  const { fetch, calls } = githubWithInstallation();
  const grant = await installationGrant({ app: { ...APP, installationId: "42" }, privateKey, fetch, now: NOW });
  assert.deepEqual(grant, { permissions: { contents: "read", statuses: "write" }, appSlug: "a11ign-reviewer", htmlUrl: "https://github.com/organizations/a11ign/settings/installations/42" });
  assert.deepEqual(calls.map((call) => `${call.method} ${new URL(call.url).pathname}`), ["GET /app/installations/42"], "one read, with no list and no access_tokens call");
  const [jwtHeader, payload, signature] = calls[0].authorization.replace("Bearer ", "").split(".", 3);
  assert.equal(JSON.parse(Buffer.from(payload, "base64url").toString()).iss, APP.appId);
  assert.ok(createVerify("RSA-SHA256").update(`${jwtHeader}.${payload}`).verify(publicKey, Buffer.from(signature, "base64url")), "the JWT verifies against the App's public key");
});

test("A11-172: an App with one installation, declared nowhere, is found and read; one that answers an error names the stage that failed", async () => {
  const { fetch, calls } = githubWithInstallation({ installations: [7] });
  await installationGrant({ app: APP, privateKey, fetch, now: NOW });
  assert.deepEqual(calls.map((call) => new URL(call.url).pathname), ["/app/installations", "/app/installations/7"]);
  const refused = githubWithInstallation({ status: 401 });
  await assert.rejects(() => installationGrant({ app: { ...APP, installationId: "42" }, privateKey, fetch: refused.fetch, now: NOW }), (error: unknown) => error instanceof AppTokenFailure && error.stage === "installation" && /answered 401/.test(error.message));
  await assert.rejects(() => installationGrant({ app: APP, privateKey: "not a key", fetch, now: NOW }), (error: unknown) => error instanceof AppTokenFailure && error.stage === "key");
});

test("A11-172: `app-token.ts permissions <role>` prints the grant as JSON for the doctor row, and says why on stderr when it cannot", async () => {
  const directory = temporaryDirectory("app-token-permissions-");
  const keyPath = join(directory, "reviewer.pem");
  writeFileSync(keyPath, privateKey);
  const environment = { A11Y_APP_ID: "123456", A11Y_APP_KEY_PATH: keyPath, A11Y_APP_INSTALLATION_ID: "42" };
  const { code, written } = await stdoutDuring(() => permissionsMain(["reviewer"], environment, { fetch: githubWithInstallation().fetch, now: () => NOW }));
  assert.equal(code, 0);
  assert.deepEqual(JSON.parse(written.join("")), { permissions: { contents: "read", statuses: "write" }, appSlug: "a11ign-reviewer", htmlUrl: "https://github.com/organizations/a11ign/settings/installations/42" });
  const errors = await errorsDuring(async () => {
    assert.equal(await permissionsMain(["reviewer"], { ...environment, A11Y_APP_KEY_PATH: join(directory, "missing.pem") }, { fetch: githubWithInstallation().fetch }), 1);
    assert.equal(await permissionsMain(["nobody"], environment, {}), 2);
    assert.equal(await permissionsMain(["reviewer"], { A11Y_APP_ID: "1" }, {}), 2);
  });
  assert.match(errors[0], /app token: key: .*missing\.pem cannot be read/);
});

test("HEY-75: a mint GitHub refuses for a rate limit says when to ask again, at the reply's reset", async () => {
  const { message } = await refusedMint(403, { "x-ratelimit-reset": "1800000000" });
  assert.match(message, /^app token: token: rate limited, retry after 2027-01-15T08:00:00Z: POST \S+ answered 403: /);
  assert.equal(refusalKind(message), "primary", "the retry queue still reads it as a rate limit, so it keeps a held write");
  assert.equal(refusalKind((await refusedMint(403, {}, "You have exceeded a secondary rate limit")).message), "secondary");
  assert.equal((await refusedMint(403, { "x-ratelimit-remaining": "0", "x-ratelimit-reset": "1800000000" }, "forbidden")).until, 1_800_000_000_000);
  assert.equal((await refusedMint(429, {}, "slow down")).message.startsWith("app token: token: rate limited, retry after "), true);
  assert.equal((await refusedMint(500, { "x-ratelimit-reset": "1800000000" }, "Rate Limit hit")).until, 1_800_000_000_000, "any status that says so");
  assert.match((await refusedMint(500, {}, "Server Error")).message, /^app token: token: POST \S+ answered 500: /);
  assert.match((await refusedMint(403, {}, "Resource not accessible by integration")).message, /answered 403: Resource not accessible/, "a refusal that is no rate limit stays as it was");
});

test("HEY-75: `retry-after` comes before the reset, and a refusal that names neither says a minute from now", async () => {
  await assertWaits({ "retry-after": "300", "x-ratelimit-reset": "1800000000" }, 300_000);
  await assertWaits({}, 60_000);
});

/** A refused mint of `headers` says to ask again about `wait` ms from now. */
async function assertWaits(headers: Record<string, string>, wait: number): Promise<void> {
  const before = Date.now();
  const { until } = await refusedMint(403, headers);
  assert.ok(until >= before + wait - 1000 && until <= Date.now() + wait, `${until - before} is about ${wait}`);
}

/** What a mint whose every request GitHub answers `status` with `headers` and `body` fails with. */
async function refusedMint(status: number, headers: Record<string, string>, body = "API rate limit exceeded for app") {
  const fetch: Fetch = async () => ({ status, text: async () => body, headers: { get: (name) => headers[name] ?? null } });
  const message = await mintInstallationToken({ app: { ...APP, installationId: "77" }, privateKey, fetch, now: NOW }).then(() => "", (refused: Error) => refused.message);
  return { message, until: Date.parse(rateLimitedUntilIn(message) ?? "") };
}
