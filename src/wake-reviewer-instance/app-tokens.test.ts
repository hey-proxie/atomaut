// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- the minter is a stand-in script that reads no key; nothing reaches gh
/**
 * #1348: the reviewer's GitHub App token, minted into its checkout before the pane opens and refreshed on every tick.
 */
import assert from "node:assert/strict";
import { moduleSource } from "../lib/source-text-reads.ts";
import { test } from "node:test";
import { readFileSync, writeFileSync, existsSync, mkdirSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { deliver } from "../wake/fyi-queue.ts";
import { REVIEWER_TOKEN_REFRESH_SECONDS, reviewerAppOf } from "../wake/pull-request-spawn-orders.ts";
import { ensureReviewerToken, refreshLiveReviewerTokens, reviewerTokenMinter } from "../wake/reviewer-tokens-and-checkouts.ts";
import type { homeHostConfig } from "../host/host-config.ts";
import { OUTSIDE } from "../review/review-trust.ts";
import { tmpDirForFile } from "../lib/tmp-fixture.ts";
import { agents, ROSTER, reviewOrder, world, REVIEW_ROOT } from "./reviewer-instance-fixture.ts";
import type { StubMinterOptions } from "./app-tokens.types.ts";

const APP_KEY = "/home/h/.config/agent-org/apps/a11ign-reviewer.pem";
const APP = { appId: "5289999", keyPath: APP_KEY, installationId: "170704524", slug: "a11ign-reviewer" };
const NOW_MS = 1_000_000_000_000;
const EXPIRES_IN = (seconds: number) => `${NOW_MS / 1000 + seconds} old-token\n`;

/**
 * A minter stand-in: records the key PATH it was handed (never a key), and writes a one-hour token into the directory it is given.
 * @param directory the directory the stand-in script and its log are written into
 * @param options the stand-in's behaviour
 * @param options.fail make the stand-in refuse to mint
 */
function stubMinter(directory: string, { fail = false }: StubMinterOptions = {}) {
  const script = join(directory, "mint.mjs");
  const log = join(directory, "minter.log");
  writeFileSync(script, `import { appendFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
appendFileSync(${JSON.stringify(log)}, process.env.A11Y_APP_KEY_PATH + "\\n");
if (${fail}) { console.error("app token: key: stub refusal"); process.exit(1); }
writeFileSync(join(process.env.A11Y_APP_TOKEN_DIR, "reviewer.token"), \`\${Math.floor(${NOW_MS} / 1000) + 3600} minted-token\\n\`);
`);
  return { script, calls: () => (existsSync(log) ? readFileSync(log, "utf8").trim().split("\n").filter(Boolean) : []) };
}

test("#1348 (1): a reviewer's spawn gets its token BEFORE the pane opens, and its environment names the token directory and NOT the key", () => {
  const scene = world();
  const minted: string[] = [];
  const out = deliver([reviewOrder(2398)], { agents: agents({}), roster: ROSTER }, { ...scene.deps, reviewerToken: (tree) => { minted.push(tree); return null; } });
  assert.match(out.sent[0], /\(STARTED /);
  assert.deepEqual(minted, [`${REVIEW_ROOT}/reviewer-2398`], "the token is made for the instance's own tree");
  const [create] = scene.herdr.said("workspace create");
  assert.ok(create.includes(`--env A11Y_APP_TOKEN_DIR=${REVIEW_ROOT}/reviewer-2398/node_modules/.cache/app-tokens`), create);
  assert.ok(!create.includes(APP_KEY) && !create.includes(".pem"), `the key is not named in the reviewer's environment: ${create}`);
  assert.ok(scene.events.findIndex((event) => event.includes("workspace create")) > scene.events.findIndex((event) => event.includes("worktree add")),
    "the tree exists first, as before");
});

test("#1348 (1b): a refused token refuses the spawn -- no pane, no prompt, the reason said", () => {
  const scene = world();
  const out = deliver([reviewOrder(2398)], { agents: agents({}), roster: ROSTER }, { ...scene.deps, reviewerToken: () => "the reviewer's app token could not be minted: stub refusal" });
  assert.deepEqual(out.sent, []);
  assert.match(out.refused[0], /stub refusal/);
  assert.equal(scene.herdr.said("workspace create").length, 0, "no pane was opened");
  assert.equal(scene.herdr.said("agent prompt reviewer-2398").length, 0, "and no prompt was typed");
});

test("#1348 (2): `ensureReviewerToken` MINTS into the tree's token directory through the minter, with the KEY PATH given to the minter alone", () => {
  const directory = tmpDirForFile("reviewer-token-mint-");
  const tree = join(directory, "tree");
  const stub = stubMinter(directory);
  assert.equal(ensureReviewerToken(tree, APP, { now: NOW_MS, script: stub.script }), null);
  assert.equal(readFileSync(join(tree, "node_modules/.cache/app-tokens/reviewer.token"), "utf8"), `${NOW_MS / 1000 + 3600} minted-token\n`);
  assert.deepEqual(stub.calls(), [APP_KEY], "the minter was handed the key's path");
  assert.deepEqual(readdirSync(join(tree, "node_modules/.cache/app-tokens")), ["reviewer.token"], "the scratch directory is gone");
});

/**
 * A scratch directory holding a checkout whose app-token cache directory exists: the arrange of the token cases.
 * @param prefix the prefix of the scratch directory's name
 */
function tokenCacheIn(prefix: string) {
  const directory = tmpDirForFile(prefix);
  const tree = join(directory, "tree");
  const tokens = join(tree, "node_modules/.cache/app-tokens");
  mkdirSync(tokens, { recursive: true });
  return { directory, tree, tokens };
}

test("#1348 (2b): a token with more than the refresh margin left is KEPT -- no mint -- and a stale one is replaced", () => {
  const { directory, tree, tokens } = tokenCacheIn("reviewer-token-keep-");
  const stub = stubMinter(directory);
  writeFileSync(join(tokens, "reviewer.token"), EXPIRES_IN(REVIEWER_TOKEN_REFRESH_SECONDS + 60));
  assert.equal(ensureReviewerToken(tree, APP, { now: NOW_MS, script: stub.script }), null);
  assert.equal(readFileSync(join(tokens, "reviewer.token"), "utf8"), EXPIRES_IN(REVIEWER_TOKEN_REFRESH_SECONDS + 60));
  assert.deepEqual(stub.calls(), [], "no mint for a token that is good");
  writeFileSync(join(tokens, "reviewer.token"), EXPIRES_IN(REVIEWER_TOKEN_REFRESH_SECONDS - 60));
  assert.equal(ensureReviewerToken(tree, APP, { now: NOW_MS, script: stub.script }), null);
  assert.equal(readFileSync(join(tokens, "reviewer.token"), "utf8"), `${NOW_MS / 1000 + 3600} minted-token\n`, "a stale token is replaced");
  assert.equal(stub.calls().length, 1);
});

test("#1348 (2c): a FAILED refresh keeps the token that is there, and says why", () => {
  const { directory, tree, tokens } = tokenCacheIn("reviewer-token-fail-");
  writeFileSync(join(tokens, "reviewer.token"), EXPIRES_IN(10));
  const why = ensureReviewerToken(tree, APP, { now: NOW_MS, script: stubMinter(directory, { fail: true }).script });
  assert.match(why ?? "", /could not be minted: .*stub refusal/);
  assert.equal(readFileSync(join(tokens, "reviewer.token"), "utf8"), EXPIRES_IN(10), "the old token is not overwritten by a failure");
  assert.deepEqual(readdirSync(tokens), ["reviewer.token"], "and the scratch directory is removed");
});

test("#1348 (2e): a cache that cannot be written is a NAMED refusal, not a throw: a checkout that is a file mints nothing and the tick goes on", () => {
  const directory = tmpDirForFile("reviewer-token-enotdir-");
  const tree = join(directory, "tree");
  writeFileSync(tree, "not a checkout\n");
  const stub = stubMinter(directory);
  const why = ensureReviewerToken(tree, APP, { now: NOW_MS, script: stub.script });
  assert.match(why ?? "", /could not be refreshed: .*ENOTDIR/);
  assert.deepEqual(stub.calls(), [], "the minter is never asked when the cache cannot be made");
  assert.equal(readFileSync(tree, "utf8"), "not a checkout\n", "and the checkout file is left as it was");
});

test("#1348 (2d): a host that does not declare the reviewer as an app mints NOTHING and makes no directory", () => {
  const directory = tmpDirForFile("reviewer-token-none-");
  const tree = join(directory, "tree");
  const stub = stubMinter(directory);
  assert.equal(ensureReviewerToken(tree, null, { now: NOW_MS, script: stub.script }), null);
  assert.deepEqual(stub.calls(), []);
  assert.equal(existsSync(tree), false);
});

test("#1348 (3): the per-tick refresh mints for a live INSIDE reviewer with a checkout, and skips an OUTSIDE one, a missing checkout, a fresh token and a non-reviewer", () => {
  const directory = tmpDirForFile("reviewer-token-tick-");
  const tree = (label: string) => join(directory, label);
  const tokenPath = (label: string) => join(tree(label), "node_modules/.cache/app-tokens/reviewer.token");
  for (const label of ["reviewer-1", "reviewer-2", "reviewer-4", "worker-1"]) mkdirSync(tree(label));
  mkdirSync(join(tree("reviewer-4"), "node_modules/.cache/app-tokens"), { recursive: true });
  writeFileSync(tokenPath("reviewer-4"), EXPIRES_IN(REVIEWER_TOKEN_REFRESH_SECONDS + 60));
  const agents = [{ label: "reviewer-1" }, { label: "reviewer-2" }, { label: "reviewer-3" }, { label: "reviewer-4" }, { label: "worker-1" }];
  const registry = { "reviewer-2": { spawnedAt: 0, trust: OUTSIDE } };
  const stub = stubMinter(directory);
  const failures = refreshLiveReviewerTokens(agents, registry, { mint: (t) => ensureReviewerToken(t, APP, { now: NOW_MS, script: stub.script }), seams: { tree } });
  assert.deepEqual(failures, []);
  assert.deepEqual(stub.calls(), [APP_KEY], "one mint, for reviewer-1 alone");
  assert.equal(readFileSync(tokenPath("reviewer-1"), "utf8"), `${NOW_MS / 1000 + 3600} minted-token\n`);
  assert.equal(existsSync(join(directory, "reviewer-2", "node_modules")), false, "an OUTSIDE reviewer gets no token");
  assert.equal(existsSync(tree("reviewer-3")), false, "a reviewer with no checkout yet is not made one");
  assert.equal(readFileSync(tokenPath("reviewer-4"), "utf8"), EXPIRES_IN(REVIEWER_TOKEN_REFRESH_SECONDS + 60), "a fresh token is kept");
});

test("#1348 (3a): a failed refresh is RETURNED, labelled, so `main` can say which reviewer's token is stale", () => {
  const directory = tmpDirForFile("reviewer-token-tick-fail-");
  const tree = (label: string) => join(directory, label);
  mkdirSync(tree("reviewer-1"));
  const failures = refreshLiveReviewerTokens([{ label: "reviewer-1" }], {}, { mint: (t) => ensureReviewerToken(t, APP, { now: NOW_MS, script: stubMinter(directory, { fail: true }).script }), seams: { tree } });
  assert.equal(failures.length, 1);
  assert.match(failures[0], /^reviewer-1: the reviewer's app token could not be minted: .*stub refusal/);
});

test("#1348 (3b): `main` hands `deliver` the refresh, once, and the same minter the spawn uses (a SOURCE pin on this one wire: `main` is not driven whole by any test)", () => {
  const source = moduleSource("wake.ts");
  assert.equal(source.split("reviewerRefresh: (live) => refreshLiveReviewerTokens(live, wiring.reviewer.reviewerRegistry, { mint: wiring.reviewer.reviewerMint }),").length - 1, 1, "one wire, in `main`");
  assert.equal(source.split("reviewerToken: wiring.reviewer.reviewerMint,").length - 1, 1, "the spawn's minter is the same one");
});

test("#1348 (4): an UNREADABLE host declaration is NOT 'no app': the reviewer's app is unknown, and every mint is refused by name, with no directory made", () => {
  const directory = tmpDirForFile("reviewer-token-unreadable-");
  const tree = join(directory, "tree");
  mkdirSync(tree);
  const app = reviewerAppOf(() => { throw new Error("the declaration cannot be read: /nowhere/host.json"); });
  assert.ok("unknown" in app, "the app is unknown, not null");
  const why = reviewerTokenMinter(app)(tree);
  assert.match(why ?? "", /cannot be read, so the reviewer's app is unknown: the declaration cannot be read/);
  assert.equal(existsSync(join(tree, "node_modules")), false, "nothing was minted into, or made in, the tree");
});

test("#1348 (4a): a host that declares the reviewer on user accounts has NO app, and mints nothing (as before)", () => {
  const app = reviewerAppOf(() => ({}) as ReturnType<typeof homeHostConfig>);
  assert.deepEqual(app, { app: null });
  const tree = join(tmpDirForFile("reviewer-token-user-"), "tree");
  assert.equal(reviewerTokenMinter(app)(tree), null);
});

test("#1348 (5): THE TICK REFRESHES: `deliver` asks for the live reviewers' tokens every tick, even with no order in it, and returns what they could not get", () => {
  const scene = world();
  const seen: string[][] = [];
  const out = deliver([], { agents: [{ label: "reviewer-1", status: "idle" }], roster: ROSTER }, { ...scene.deps, reviewerRefresh: (live) => { seen.push(live.map((a) => a.label)); return ["reviewer-1: stub refusal"]; } });
  assert.deepEqual(seen, [["reviewer-1"]], "one refresh, for the live reviewer");
  assert.deepEqual(out.tokenFailures, ["reviewer-1: stub refusal"]);
});
