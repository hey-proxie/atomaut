// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- the wrapper is RUN here against a stub `gh-real` (`A11Y_GH_REAL`) and a stub minter (`A11Y_APP_NODE`/`A11Y_APP_TOKEN_SCRIPT`); no `gh` starts and nothing reaches the network or any account's config. a11ign/a11ign#5044 step 1 (agent-org#955): `reviewer` IS A FOURTH ROLE IN `github.identity`, AND NOTHING CHANGES UNTIL A HOST DECLARES IT.
/**
 * The reviewer App's role is unchanged until a host declares it.
 * `A11Y_APP_ROLES` is not overridden: overriding it would test the override and not the host's rendered wrapper.
 * This file writes no host config of its own: a bare one is refused when wake.ts imports, so the host comes from the run.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { tokenPath } from "../gh/app-token-cache.ts";
import { renderWrapper, wrapperRoles } from "../../plugins/github/wrapper.ts";
import { wrapperInputsOf } from "../plugins/host-place.ts";
import { APP_ROLE_LANE_OWNER } from "../ownership/lane-ownership.ts";
import { parseLine } from "../gh-ledger/parse-ledger.ts";
import { temporaryDirectory, temporaryDirectoryForFile } from "../lib/tmp-fixture.ts";

import { GITHUB_ROLES, HostConfigRefusal, parseHostConfig, roleIdentity } from "../host/host-config.ts";
import { SUPPORTED_SCHEMA } from "../project/project-config.ts";
import { reviewerEnvironment } from "../wake/pull-request-spawn-orders.ts";

const HOST = {
  schema: SUPPORTED_SCHEMA, home: "/home/h", binDir: "/home/h/bin", primary: "p", projects: [{ id: "p", checkout: "/home/h/p" }],
  gh: { workers: "/home/h/workers", leads: "/home/h/leads", leadsHeader: [], leadsWorkspaces: [] },
};
const parse = (extra: Record<string, unknown>) => parseHostConfig(JSON.stringify({ ...HOST, ...extra }), "host.json");
/** The error the host reader throws for `extra`, or null when it accepts the host. */
const thrownByParse = (extra: Record<string, unknown>): { error: unknown } | null => {
  try { parse(extra); return null; } catch (error) { return { error }; }
};
const refusalField = (extra: Record<string, unknown>) => {
  const outcome = thrownByParse(extra);
  if (outcome === null) return "not refused";
  const { error } = outcome;
  return error instanceof HostConfigRefusal ? error.field : `not a refusal: ${error}`;
};
/**
 * The wrapper as the GitHub plugin renders it for a host (A11-160: the renderer is the plugin's).
 * @param host the parsed host config to render for
 */
const renderedFor = (host: ReturnType<typeof parse>) => renderWrapper(wrapperInputsOf(host)) as string;
const REVIEWER_APP = { mode: "github-apps", appId: "424242", keyPath: "/home/h/.config/agent-org/apps/a11ign-reviewer.pem", slug: "a11ign-reviewer" };
/** The value the wake side puts in the reviewer instance's environment: the wrapper is driven with THIS, so the two halves cannot drift apart. */
const REVIEWER_ROLE = reviewerEnvironment("reviewer-7").ATOMAUT_GH_ROLE;

test("#955: `reviewer` is a role `github.identity` accepts, `user-accounts` unless a host says otherwise, and the other three are unmoved", () => {
  assert.deepEqual([...GITHUB_ROLES], ["scheduler", "workers", "managers", "reviewer"]);
  assert.equal(REVIEWER_ROLE, "reviewer", "the wake side names the role the declaration spells");
  assert.deepEqual(GITHUB_ROLES.map((role) => roleIdentity(parse({}), role).mode), ["user-accounts", "user-accounts", "user-accounts", "user-accounts"],
    "a host that says nothing is user-accounts for the reviewer, as for every role");
  const declared = parse({ github: { identity: { reviewer: REVIEWER_APP } } });
  assert.deepEqual(roleIdentity(declared, "reviewer"), REVIEWER_APP);
  assert.deepEqual(GITHUB_ROLES.filter((role) => roleIdentity(declared, role).mode === "github-apps"), ["reviewer"], "only the role that was named moved");
  assert.deepEqual(wrapperRoles(renderedFor(declared)), ["reviewer"]);
  assert.deepEqual(wrapperRoles(renderedFor(parse({}))), [], "NEGATIVE CONTROL: nothing declared renders no app role, so the wrapper takes none of the app paths");
});

/**
 * Asserts that the reader refuses `extra`, and that the refusal's text names all four roles.
 * @param extra the github.identity entries to parse
 */
function assertRefusalNamesRoles(extra: Record<string, unknown>): void {
  try {
    parse(extra);
    assert.fail("the typo was accepted");
  } catch (error) {
    assert.match((error as Error).message, /scheduler, workers, managers, reviewer\b/, "the refusal's text names all four roles");
  }
}

test("#955: a typo of the role is still refused by FIELD NAME, and a half-flipped reviewer is refused as any role's is", () => {
  const role = (value: unknown, name: string) => ({ github: { identity: { [name]: value } } });
  assert.equal(refusalField(role(REVIEWER_APP, "reviewers")), "github.identity.reviewers", "a typo would leave the reviewer on the account while looking migrated");
  assert.equal(refusalField(role(REVIEWER_APP, "Reviewer")), "github.identity.Reviewer");
  assert.equal(refusalField(role({ mode: "user-accounts", appId: "1" }, "reviewer")), "github.identity.reviewer.appId");
  assert.equal(refusalField(role({ mode: "github-apps", appId: "1" }, "reviewer")), "github.identity.reviewer.keyPath");
  assert.equal(refusalField(role(REVIEWER_APP, "reviewer")), "not refused", "POSITIVE CONTROL: the valid form is not refused by any of the above");
  assertRefusalNamesRoles(role(REVIEWER_APP, "reviewers"));
});

test("#955: the reviewer App owns no review-only lane, and its token is cached in a file of its own beside the other roles'", () => {
  assert.equal(APP_ROLE_LANE_OWNER.reviewer, null, "a reviewer App only reviews; it authors no pull request");
  assert.equal(tokenPath("/cache", "reviewer"), "/cache/reviewer.token");
  assert.notEqual(tokenPath("/cache", "reviewer"), tokenPath("/cache", "workers"), "one role's refresh never races another's");
});

/**
 * Writes the wrapper a host renders for the identity and returns its path. It is built inside each test, never at import: a role the reader refuses turns that test red and not the whole file.
 * @param identity the github.identity entries the host declares
 */
const wrapperFor = (identity: Record<string, unknown>) => {
  const rendered = join(temporaryDirectoryForFile("reviewer-app-role-wrapper-"), "gh");
  writeFileSync(rendered, renderedFor(parse(Object.keys(identity).length === 0 ? {} : { github: { identity } })), { mode: 0o755 });
  return rendered;
};
const DECLARED = () => wrapperFor({ reviewer: { ...REVIEWER_APP, installationId: "9001" } });
const UNDECLARED = () => wrapperFor({});
const WORKERS_ONLY = () => wrapperFor({ workers: { mode: "github-apps", appId: "id-workers", keyPath: "/nonexistent-955/workers.pem" } });
const LEDGER_NOW = "2026-10-11T12:00:00Z";
const BOT = "a11ign-bot";

/**
 * Asserts that a value of the switch other than `1` leaves the call on the reviewer's own account.
 * @param value the value of ATOMAUT_REVIEWER_REFUSAL to try
 */
function assertValueIsNotTheSwitch(value: string): void {
  const declaredHost = host(DECLARED());
  const call = declaredHost.run({ ...asReviewer, ATOMAUT_REVIEWER_REFUSAL: value, MINT_FAIL: MINT_401 }, "pr", "view", "955");
  assert.deepEqual([call.status, call.stdout], [0, "token=none args=pr view 955\n"], `ATOMAUT_REVIEWER_REFUSAL=${JSON.stringify(value)} is not the switch`);
}

/**
 * A host: the workers' and leads' config directories, the REVIEWER's own (`/home/agent/reviewer/gh`, whose account is `a11ign-bot`), a stub `gh-real`
 * that prints the token it was given, and a stub minter that counts its runs. `run` is the wrapper as a reviewer instance reaches it: the
 * reviewer's config, a workspace id, and the role the wake side declares.
 * @param wrapper the path of the rendered wrapper script to run
 */
function host(wrapper: string) {
  const root = temporaryDirectory("reviewer-app-role-host-");
  for (const [dir, login] of [["workers", "a11ign-ai-workers"], ["leads", "a11ign-ai-leads"], ["reviewer", BOT]]) {
    mkdirSync(join(root, dir, "gh"), { recursive: true });
    writeFileSync(join(root, dir, "gh", "hosts.yml"), `github.com:\n    user: ${login}\n    oauth_token: not-a-token\n`);
  }
  writeFileSync(join(root, "leads", "workspaces.txt"), "# w6 ceo\nw6\n");
  const stub = join(root, "gh-real");
  writeFileSync(stub, ["#!/bin/sh", `echo "token=\${GH_TOKEN:-none} args=$*"`, `exit \${STUB_STATUS:-0}`, ""].join("\n"), { mode: 0o755 });
  const minter = join(root, "mint.sh");
  const count = join(root, "mint-count");
  writeFileSync(minter, [
    `echo run >> "${count}"`, "cat > /dev/null",
    `echo "$A11Y_APP_ID|$A11Y_APP_KEY_PATH|$A11Y_APP_INSTALLATION_ID|$1" > "${join(root, "handed")}"`,
    `[ -n "$MINT_FAIL" ] && { echo "$MINT_FAIL" >&2; exit 1; }`,
    `echo "$(( $(date +%s) + 3600 )) $MINT_TOKEN" > "$A11Y_APP_TOKEN_DIR/$1.token"`,
    `printf %s "$MINT_TOKEN"`, ""].join("\n"));
  const reviewerDir = join(root, "reviewer", "gh");
  const run = (extra: Record<string, string>, ...args: string[]) => {
    const env = {
      PATH: process.env.PATH ?? "", A11Y_GH_REAL: stub, A11Y_WORKERS_DIR: join(root, "workers"), A11Y_LEADS_DIR: join(root, "leads"),
      A11Y_GH_LEDGER_NOW: LEDGER_NOW, A11Y_GH_READ_CACHE: "off", A11Y_APP_TOKEN_DIR: join(root, "tokens"), A11Y_APP_NODE: "sh",
      A11Y_APP_TOKEN_SCRIPT: minter, MINT_TOKEN: "ghs_reviewer_minted", GH_CONFIG_DIR: reviewerDir, HERDR_WORKSPACE_ID: "w9", ...extra,
    };
    const ran = spawnSync("sh", [wrapper, ...args], { encoding: "utf8", env, input: "" });
    return { status: ran.status, stdout: ran.stdout, stderr: ran.stderr };
  };
  const mints = () => (existsSync(count) ? readFileSync(count, "utf8").split("\n").filter(Boolean).length : 0);
  const ledgerPath = join(reviewerDir, "gh-calls.tsv");
  const lines = () => (existsSync(ledgerPath) ? readFileSync(ledgerPath, "utf8").split("\n").filter(Boolean) : []);
  const handed = () => readFileSync(join(root, "handed"), "utf8").trim();
  return { root, run, mints, lines, handed };
}
const asReviewer = { ATOMAUT_GH_ROLE: REVIEWER_ROLE };

test("#955 POSITIVE CONTROL: a host that declares `reviewer` as `github-apps` sends a call carrying the role out on the reviewer App's minted token", () => {
  const declaredHost = host(DECLARED());
  const call = declaredHost.run(asReviewer, "pr", "view", "955");
  assert.equal(call.stdout, "token=ghs_reviewer_minted args=pr view 955\n", "the stub's OWN marker is seen: the call reached gh-real as the App's");
  assert.equal(call.status, 0);
  assert.equal(declaredHost.mints(), 1, "one mint, for the role");
  assert.equal(declaredHost.handed(), `424242|${REVIEWER_APP.keyPath}|9001|reviewer`, "the minter is handed the reviewer's declared app, id, key and installation, and the role");
  assert.deepEqual(declaredHost.lines().map((line) => parseLine(line)?.account), ["app:reviewer"], "the ledger names the App, so its pool is not charged to a11ign-bot");
  const second = declaredHost.run(asReviewer, "pr", "list");
  assert.equal(second.stdout, "token=ghs_reviewer_minted args=pr list\n", "the next call is served from the cache file");
  assert.equal(declaredHost.mints(), 1, "and starts no second process");
  assert.ok(existsSync(join(declaredHost.root, "tokens", "reviewer.token")), "the token is cached under the role's own name");
});

test("#955 NEGATIVE CONTROL: a host that declares nothing sends the same call out as the config's account, with no minter started, byte for byte", () => {
  const undeclaredHost = host(UNDECLARED());
  const withRole = undeclaredHost.run(asReviewer, "pr", "view", "955");
  assert.equal(withRole.stdout, "token=none args=pr view 955\n", "the stub ran and saw NO token: the call is the reviewer config's own");
  assert.equal(undeclaredHost.mints(), 0, "no minter was started");
  assert.equal(existsSync(join(undeclaredHost.root, "tokens")), false, "and no token directory was made");
  assert.deepEqual(undeclaredHost.lines().map((line) => parseLine(line)?.account), [BOT], "the ledger names the account the call went out as, as it always did");
  const without = host(UNDECLARED());
  const bare = without.run({}, "pr", "view", "955");
  assert.deepEqual([withRole.status, withRole.stdout, withRole.stderr], [bare.status, bare.stdout, bare.stderr], "the variable changes nothing the caller can see");
  assert.deepEqual(undeclaredHost.lines(), without.lines(), "nor the ledger line, byte for byte");
  assert.ok(undeclaredHost.lines().length === 1, "POSITIVE CONTROL: there is a line to compare, so the equality above is not two empty lists");
});

test("#955: an App declared for ANOTHER role never reaches the reviewer: no token, no minter (the #817 failure, which `reviewer` must not reopen)", () => {
  const workersOnlyHost = host(WORKERS_ONLY());
  const call = workersOnlyHost.run(asReviewer, "pr", "view", "955");
  assert.equal(call.stdout, "token=none args=pr view 955\n", "the reviewer was handed no workers token: it would author the PR it reviews");
  assert.equal(workersOnlyHost.mints(), 0);
  assert.deepEqual(workersOnlyHost.lines().map((line) => parseLine(line)?.account), [BOT]);
  const worker = workersOnlyHost.run({ GH_CONFIG_DIR: join(workersOnlyHost.root, "workers", "gh"), MINT_TOKEN: "ghs_workers_minted" }, "pr", "view", "955");
  assert.match(worker.stdout, /^token=ghs_workers_minted /, "POSITIVE CONTROL: the workers' App is live in this host, so the reviewer's `none` is the rule and not a dead App");
});

test("#955: the reviewer config alone names no role: a declared reviewer App is reached by `ATOMAUT_GH_ROLE`, never by the directory (#817)", () => {
  const declaredHost = host(DECLARED());
  const bare = declaredHost.run({}, "pr", "view", "955");
  assert.equal(bare.stdout, "token=none args=pr view 955\n", "an instance started without the role is the account, not an App");
  assert.equal(declaredHost.mints(), 0);
  const named = declaredHost.run(asReviewer, "pr", "view", "955");
  assert.match(named.stdout, /^token=ghs_reviewer_minted /, "POSITIVE CONTROL: the same host, the role named");
});

/**
 * Turns the reviewer refusal on when its value is exactly `1`; it ships OFF, because until the reviewer's token cache is writable a refusal would stop every review.
 * With it on, a reviewer call whose App token cannot be minted is refused and never sent as the account.
 */
const SWITCH_ON = { ATOMAUT_REVIEWER_REFUSAL: "1" };
const MINT_401 = "app token: token: POST answered 401";

test("#955 (ruled by #1347, switch on by #1399): a mint that fails REFUSES the reviewer's call: nothing goes out as `a11ign-bot`, the reason is on stderr, and ONE incident is recorded", () => {
  const declaredHost = host(DECLARED());
  const call = declaredHost.run({ ...asReviewer, ...SWITCH_ON, MINT_FAIL: MINT_401 }, "pr", "view", "955");
  assert.deepEqual([call.status, call.stdout], [1, ""], "REFUSED: non-zero, and the stub that would have sent the review never ran");
  assert.match(call.stderr, /^gh: refused: the reviewer call is NOT sent as the account\. app-token reviewer failed for App .+: app token: token: POST answered 401 \(exit 1\)\n$/,
    "the caller reads the role, the App and the mint failure on stderr");
  const parsed = declaredHost.lines().map((line) => parseLine(line));
  assert.deepEqual(parsed.map((p) => p?.resource), ["incident"], "the incident is the only line: no call was sent");
  assert.match(declaredHost.lines()[0], /app-token reviewer failed, refused, not sent as the account: app token: token: POST answered 401 \(exit 1\)/);
  declaredHost.run({ ...asReviewer, ...SWITCH_ON, MINT_FAIL: "again" }, "pr", "view", "955");
  assert.equal(declaredHost.mints(), 1, "the failed role is not asked again inside the window, and is still refused there");
});

test("#1399: with the switch OFF (the default) a mint that fails falls back: the reviewer's call goes out as the config's account, and the incident is still recorded", () => {
  const declaredHost = host(DECLARED());
  const call = declaredHost.run({ ...asReviewer, MINT_FAIL: MINT_401 }, "pr", "view", "955");
  assert.equal(call.status, 0, "NOT REFUSED: the call goes through, as it did before #1347");
  assert.equal(call.stdout, "token=none args=pr view 955\n", "the stub ran and saw NO token: the call is the reviewer config's own account");
  assert.equal(call.stderr, "", "and nothing is said on stderr");
  assert.equal(declaredHost.mints(), 1, "the one mint was asked, and it failed");
  assert.equal(parseLine(declaredHost.lines()[0])?.resource, "incident");
  assert.equal(declaredHost.lines().length, 2, "the incident, then the call's own line");
  assert.match(declaredHost.lines()[0], /app-token reviewer failed, fell back to the account: app token: token: POST answered 401 \(exit 1\)/, "POSITIVE CONTROL: the incident is written, and it names the fallback");
  assert.equal(parseLine(declaredHost.lines()[1])?.account, BOT, "the call is recorded against the account it went out as");
});

test("#1399: only the value `1` turns the switch on: any other value, or an empty one, falls back as the default does", () => {
  for (const value of ["0", "true", "yes", ""]) assertValueIsNotTheSwitch(value);
});
