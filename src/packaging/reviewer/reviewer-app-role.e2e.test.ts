// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- the wrapper is RUN here against a stub `gh-real` (`A11Y_GH_REAL`) and a stub minter (`A11Y_APP_NODE`/`A11Y_APP_TOKEN_SCRIPT`); no `gh` starts and nothing reaches the network or any account's config. a11ign/a11ign#5044 step 1 (agent-org#955): `reviewer` IS A FOURTH ROLE IN `github.identity`, AND NOTHING CHANGES UNTIL A HOST DECLARES IT.
/**
 * The reviewer App's role is unchanged until a host declares it.
 * `A11Y_APP_ROLES` is not overridden: overriding it would test the override and not the host's rendered wrapper.
 * This file writes no host config of its own: a bare one is refused when wake.ts imports, so the host comes from the run.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseLine } from "../../gh-ledger/parse-ledger.ts";
import { temporaryDirectoryForFile } from "../../lib/temporary-fixture.ts";
import { REVIEWER_APP, parse, REVIEWER_ROLE, renderedFor, BOT } from "./reviewer-app-role.test.support.ts";
import { mkdirSync, readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";


import { temporaryDirectory } from "../../lib/temporary-fixture.ts";



import { LEDGER_NOW } from "./reviewer-app-role.test.support.ts";

/**
 * Writes the wrapper a host renders for the identity and returns its path. It is built inside each test, never at import: a role the reader refuses turns that test red and not the whole file.
 * @param identity the github.identity entries the host declares
 */
const wrapperFor = (identity: Record<string, unknown>) => {
  const rendered = join(temporaryDirectoryForFile("reviewer-app-role-wrapper-"), "gh");
  const declared = Object.keys(identity).length === 0 ? {} : { github: { identity } };
  writeFileSync(rendered, renderedFor(parse(declared)), { mode: 0o755 });
  return rendered;
};

const DECLARED = () => wrapperFor({ reviewer: { ...REVIEWER_APP, installationId: "9001" } });

const UNDECLARED = () => wrapperFor({});

const WORKERS_ONLY = () => wrapperFor({ workers: { mode: "github-apps", appId: "id-workers", keyPath: "/nonexistent-955/workers.pem" } });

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
  for (const [directory, login] of [["workers", "a11ign-ai-workers"], ["leads", "a11ign-ai-leads"], ["reviewer", BOT]]) {
    mkdirSync(join(root, directory, "gh"), { recursive: true });
    writeFileSync(join(root, directory, "gh", "hosts.yml"), `github.com:\n    user: ${login}\n    oauth_token: not-a-token\n`);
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
  const reviewerDirectory = join(root, "reviewer", "gh");
  const run = (extra: Record<string, string>, ...commandArguments: string[]) => {
    const environment = {
      PATH: process.env.PATH ?? "", A11Y_GH_REAL: stub, A11Y_WORKERS_DIR: join(root, "workers"), A11Y_LEADS_DIR: join(root, "leads"),
      A11Y_GH_LEDGER_NOW: LEDGER_NOW, A11Y_GH_READ_CACHE: "off", A11Y_APP_TOKEN_DIR: join(root, "tokens"), A11Y_APP_NODE: "sh",
      A11Y_APP_TOKEN_SCRIPT: minter, MINT_TOKEN: "ghs_reviewer_minted", GH_CONFIG_DIR: reviewerDirectory, HERDR_WORKSPACE_ID: "w9", ...extra,
    };
    const ran = spawnSync("sh", [wrapper, ...commandArguments], { encoding: "utf8", env: environment, input: "" });
    return { status: ran.status, stdout: ran.stdout, stderr: ran.stderr };
  };
  const mints = () => (existsSync(count) ? readFileSync(count, "utf8").split("\n").filter(Boolean).length : 0);
  const ledgerPath = join(reviewerDirectory, "gh-calls.tsv");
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
  for (const value of ["true", ""]) assertValueIsNotTheSwitch(value);
});
