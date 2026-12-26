// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: GH_TOKEN
/**
 * The policy half, what the Octo STS identity accepts, is pinned in a11ign because it cannot be read from this checkout.
 * This file must stay token-free, since the acceptance job has none, so the live read, which spawns gh, lives in its own file.
 * The issues permission already existed for an earlier reason, so the test only pins that this change did not add or widen it.
 * The gate runs under the host's own identity and never reads the arming token, which exists only inside Actions.
 */
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { HOME_CHECKOUT } from "../../project/project-config.ts";
import { trackedTopLevelDirectories } from "../../specs/region-paths.ts";
import { parse as parseYaml } from "yaml";
import { runArmPr, EXIT, looksPoolRefused, refusalScope } from "../../pulls/arm-pr-program.ts";
import type { Pool } from "../../gh/api-pool.ts";
import type { WorkflowFile, WorkflowGrants } from "./auto-arm-token.types.ts";
import { forgetActivation, substituteCodeHost } from "../../plugins/active.ts";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import { fakePull } from "../../plugins/fakes/pulls/code-host-pulls.ts";
import { greenUnheldPrNumbers } from "../../work-gate/causes/pr-checks.ts";
import { readUnarmed } from "../../work-gate/reads.ts";
import { greenUnarmedOrders } from "../../work-gate/pr-orders/pr-gate-readings.ts";
import { CAUSES } from "../../failures/cause-declaration.ts";

const WORKFLOWS = join(HOME_CHECKOUT, ".github/workflows");
const WORKFLOW = join(WORKFLOWS, "auto-arm.yml");

/** The secret every arming workflow step reads. A test pins its name, since a rename would quietly move CI onto a different credential. Its scope is org-level, and a repository-level copy with the same name would shadow it; no test can read that. */
const SECRET_NAME = "A11IGN_BOT_TOKEN";

/** The machine account expected to hold it, and that no session uses. It must not be the reviewer, which approves and must not also arm the merge, or main's review requirement is decorative. It must not be a session's identity, or CI's merges would be credited to a session. It is named here and not imported, since the split from a11ign left no copy, and a11ign's auto-arm-token-live.test.ts compares its own copy with who GitHub says acted. */
const SECRET_HOLDER = "a11ign-ci";

/** Accounts that must never act with the secret: the chairman's personal one. */
const PERSONAL_ACCOUNTS = new Set(["DanBeckDev"]);

/** Somebody's identity rather than CI's: the reviewer and the two session accounts must never HOLD the secret. */
const NOT_CI_ACCOUNTS = new Set(["a11ign-bot", "a11ign-ai-workers", "a11ign-ai-leads"]);

const jobs = () => (parseYaml(readFileSync(WORKFLOW, "utf8")) as WorkflowFile).jobs;

/** The two jobs that arm, and so the two that hold a minted token (`stalled` only reads, and keeps `github.token`). They mint rather than use GITHUB_TOKEN, because GitHub does not start workflows from events that token creates, so the merges they make would fire nothing. A fallback to a stored token or GITHUB_TOKEN that arms quietly would bring that defect back. */
const MINTING_JOBS = ["arm", "sweep"] as const;

/** These subtests read a11ign's own auto-arm.yml. The fixture project's copy is a stub with no arm or sweep jobs, so they skip there and run wherever the tracked packages/ tree is present. */
const SKIP_FIXTURE = trackedTopLevelDirectories().includes("packages") ? false
  : "the fixture's auto-arm.yml is a stub with no #4198 arm or sweep jobs: this asserts a11ign's own arming workflow, which only the a11ign checkout carries";

function assertMintsAutoArmIdentity(jobName: string): void {
  const mint = jobs()[jobName]?.steps.find((s) => s.uses?.startsWith("octo-sts/action@"));
  assert.ok(mint, `${jobName} must mint with octo-sts/action`);
  assert.equal(mint.with?.identity, "auto-arm", `${jobName} must ask for the auto-arm identity`);
  assert.match(mint.uses ?? "", /^octo-sts\/action@[0-9a-f]{40}$/, `${jobName}: pin the commit, not the movable tag`);
}

test("#4198: arm and sweep mint the arming token with octo-sts/action, pinned to its commit, for the auto-arm identity", { skip: SKIP_FIXTURE }, () => {
  for (const jobName of MINTING_JOBS) assertMintsAutoArmIdentity(jobName);
});

function assertTokenReaderAfterMint(jobName: string): void {
  const steps = jobs()[jobName]?.steps ?? [];
  const mint = steps.findIndex((s) => s.uses?.startsWith("octo-sts/action@"));
  assert.ok(mint !== -1 && steps[mint]?.id, `${jobName}: the mint step needs an id for a later step to read its output`);
  const user = steps.findIndex((s) => s.env?.GH_TOKEN === `\${{ steps.${steps[mint]?.id}.outputs.token }}`);
  assert.ok(user > mint, `${jobName}: a step must read GH_TOKEN from steps.<mint>.outputs.token, after the mint (mint ${mint}, reader ${user})`);
}

test("MUTATION TARGET (#4198): the step that reads the minted token comes AFTER the step that mints it, in both jobs", { skip: SKIP_FIXTURE }, () => {
  for (const jobName of MINTING_JOBS) assertTokenReaderAfterMint(jobName);
});

test("#4198: arm and sweep hold contents: read and id-token: write and nothing else -- the writes come from the minted token", { skip: SKIP_FIXTURE }, () => {
  for (const jobName of MINTING_JOBS) {
    assert.deepEqual(jobs()[jobName]?.permissions, { contents: "read", "id-token": "write" }, `${jobName}: permissions`);
  }
});

test("#4198 MUTATION TARGET: NO step of arm or sweep reads secrets.* or github.token, anywhere in the step -- the fallback is #416's "
  + "defect restored quietly -- and `stalled`, which only reads, keeps github.token", { skip: SKIP_FIXTURE }, () => {
  for (const jobName of MINTING_JOBS) {
    const steps = jobs()[jobName]?.steps ?? [];
    for (const step of steps) {
      assert.doesNotMatch(JSON.stringify(step), /github\.token|secrets\./,
        `${jobName}: ${step.run ?? step.uses} reads a stored or fallback token (env, with: or run:)`);
    }
  }
  const stalled = jobs().stalled?.steps ?? [];
  assert.ok(stalled.some((s) => s.env?.GH_TOKEN === "${{ github.token }}"),
    "POSITIVE CONTROL for the scan above: `stalled` is the one job that keeps GITHUB_TOKEN, so the pattern can find it");
});

test("#4198: the stored-token name is gone from auto-arm.yml's parsed jobs -- no step maps A11IGN_BOT_TOKEN or FALLBACK_TOKEN", { skip: SKIP_FIXTURE }, () => {
  const names = Object.values(jobs()).flatMap((job) => job.steps.flatMap((s) => Object.keys(s.env ?? {})));
  assert.ok(names.includes("GH_TOKEN"), "POSITIVE CONTROL: the scan sees the env names the jobs do set");
  assert.deepEqual(names.filter((n) => n === SECRET_NAME || n === "FALLBACK_TOKEN"), []);
});

test("A11IGN_BOT_TOKEN never appears as a bare CLI argument anywhere in the workflow", () => {
  const text = readFileSync(WORKFLOW, "utf8");
  assert.doesNotMatch(text, /gh [^\n]*A11IGN_BOT_TOKEN/,
    "the token must reach `gh` only via the GH_TOKEN environment variable it reads automatically, never "
    + "as an explicit --token flag or similar, which would put the value on a process command line");
});

test("issues: write is NOT added for this -- #333 already measured that granting it changes nothing", { skip: SKIP_FIXTURE }, () => {
  const document = parseYaml(readFileSync(WORKFLOW, "utf8")) as WorkflowGrants;
  assert.equal(document.permissions.issues, "write");
  assert.equal(document.permissions.contents, "write");
  assert.equal(document.permissions["pull-requests"], "write");
  assert.equal(Object.keys(document.permissions).length, 3,
    "no permission beyond the three already here (contents, pull-requests, issues) should have been "
    + "added for this token change");
});

function secretsRead(workflow: string): string[] {
  return secretsIn(readFileSync(join(WORKFLOWS, workflow), "utf8"));
}

/**
 * Every `secrets.X` a workflow reads, so a step that reads a DIFFERENT secret is visible by name.
 * @param text the workflow's YAML source
 */
function secretsIn(text: string): string[] {
  return text.matchAll(/secrets\.([A-Z0-9_]+)/g).map((m) => m[1]).toArray();
}

test("#2358/#4198/#4486: neither nightly.yml nor auto-arm.yml reads a stored secret at all", { skip: SKIP_FIXTURE }, () => {
  for (const [workflow, uses] of [["auto-arm.yml", 0], ["nightly.yml", 0]] as const) {
    assert.deepEqual(secretsRead(workflow), Array.from({ length: uses }, () => SECRET_NAME),
      `${workflow} must read exactly ${uses} x secrets.${SECRET_NAME} and nothing else. A rename moves CI onto `
      + `another credential without a red test; \`${SECRET_HOLDER}\` holds ${SECRET_NAME} (#2358), so a `
      + "change of name is a change of who acts, and belongs on a row");
  }
});

test("#2358: the named holder is a machine account -- not a person, not the reviewer, not a session", () => {
  assert.ok(!PERSONAL_ACCOUNTS.has(SECRET_HOLDER),
    `${SECRET_HOLDER} is a personal account: CI would act as the chairman again (#1950/#2333, #2358)`);
  assert.ok(!NOT_CI_ACCOUNTS.has(SECRET_HOLDER),
    `${SECRET_HOLDER} is the reviewer's or a session's identity: the approver would arm and complete the merge, `
    + "or a session would be credited with CI's merges");
  assert.ok(PERSONAL_ACCOUNTS.size > 0 && NOT_CI_ACCOUNTS.size > 0 && /^[\w-]+$/.test(SECRET_HOLDER));
});

test("#2358: trunk.yml no longer reads the arming secret -- the auto-revert path that used it is gone "
  + "(#2356), so the arming identity is not what trunk runs as", () => {
  assert.ok(!secretsRead("trunk.yml").includes(SECRET_NAME),
    "trunk.yml reads the arming secret again: that is the revert path #2356 removed, or a new use of an "
    + "identity that completes merges, and either belongs on a row before it lands");
  assert.deepEqual(secretsIn("env:\n  GH_TOKEN: ${{ secrets.A11IGN_BOT_TOKEN }}\n"), [SECRET_NAME],
    "the reader must find a secret where one is named");
});

function assertNothingArmedOrLabelled({ calls, armed }: ReturnType<typeof driveRefusal>): void {
  assert.equal(armed, false, "nothing was armed on either path: `Unreadable is not unheld` (#645) is untouched by this row");
  assert.equal(calls.filter((c) => c.startsWith("armPullAuto ")).length, 0, "no arm was attempted");
  assert.equal(calls.filter((c) => c.startsWith("addLabelsToPull ")).length, 0, "and nothing labelled");
}

/**
 * Drives runArmPr with the pull request's read refused with message, and captures what it said.
 * The pool a refused read names is the code host's (graphqlPoolOf).
 * @param message the refusal the pull request's read throws
 * @param pool the pool the probe's headers name, or null when the probe brought no headers back
 */
function driveRefusal(message: string, pool: Pool | null = null) {
  const lines: string[] = [];
  const host = createFakeCodeHost();
  const { rowsWorld: world } = host;
  world.repo = "a11ign/a11ign";
  world.pool = pool;
  const pull = fakePull(world, 1958);
  world.failures.set("readPullForArming", new Error(message));
  substituteCodeHost(host);
  const code = runArmPr({
    argv: ["--pr=1958", "--repo=a11ign/a11ign"], env: {},
    sleep: () => "ok" as const, log: (line: string) => { lines.push(line); }, error: (line: string) => { lines.push(line); },
  });
  return { code, said: lines.join("\n"), calls: world.calls, armed: pull.armed };
}

afterEach(() => forgetActivation());

const POOL_REFUSAL = "GraphQL: API rate limit already exceeded for user ID 46429371.";
const ONE_PR_REFUSAL = "GraphQL: Could not resolve to a PullRequest with the number 1958.";

/** The pool a real refused GraphQL call reported: no budget left, with the reset time it carried. */
const REFUSED_403_POOL: Pool = { remaining: 0, limit: 5000, used: 5000, resource: "graphql", resetAt: "2025-09-22T19:13:44.000Z", resetInMinutes: 0 };

test("#1969 ACCEPTANCE: a token that is SET but REFUSED says the outage is REPOSITORY-WIDE and names "
  + "the minute it returns -- read from X-Ratelimit-Reset on the 403, never inferred", () => {
  const { said } = driveRefusal(POOL_REFUSAL, REFUSED_403_POOL);
  assert.match(said, /REPOSITORY-WIDE/,
    "the refusal must say the outage is not about this pull request -- that is the whole defect");
  assert.match(said, /until 19:13Z/,
    "the return time is KNOWABLE, so ceo's ruling requires it NAMED rather than slept through");
  assert.match(said, /2025-09-22T19:13:44\.000Z/, "the absolute instant too -- a reader arriving later "
    + "cannot use a relative minute");
  assert.match(said, /#1969/, "and where to read about it");
});

test("#1969 CONTROL: an ordinary unreadable pull request claims NOTHING repository-wide, and buys no "
  + "probe -- the positive control for the assertion above", () => {
  const { said, calls } = driveRefusal(ONE_PR_REFUSAL);
  assert.doesNotMatch(said, /REPOSITORY-WIDE/i);
  assert.doesNotMatch(said, /until \d{2}:\d{2}/);
  assert.match(said, /SCOPE -- this is about #1958 alone/,
    "it says the opposite explicitly rather than going quiet: silence is what #1969 is about");
  assert.equal(calls.filter((c) => c === "graphqlPoolOf").length, 0,
    "no pool probe is bought for a refusal that does not implicate the credential -- one point per 502 "
    + "would be a standing cost for an answer nobody needs");
});

test("#1969 MUTATION TARGET: the BEHAVIOUR is byte-identical across the two messages -- ceo's "
  + "constraint that no arming behaviour may branch on matched text", () => {
  const pool = driveRefusal(POOL_REFUSAL, REFUSED_403_POOL);
  const onePr = driveRefusal(ONE_PR_REFUSAL);
  assert.equal(pool.code, EXIT.CANNOT_ASK);
  assert.equal(onePr.code, EXIT.CANNOT_ASK,
    "`labels === null` refuses and exits 2 EITHER WAY -- the match may only choose the sentence");
  for (const outcome of [pool, onePr]) assertNothingArmedOrLabelled(outcome);
});

test("#1969: the reset is UNREADABLE rather than guessed when the probe brings no headers back", () => {
  const { said } = driveRefusal(POOL_REFUSAL);
  assert.match(said, /REPOSITORY-WIDE/, "the scope is still known -- it comes from the refusal, not the probe");
  assert.match(said, /could NOT read/, "and the minute is not");
  assert.doesNotMatch(said, /until \d{2}:\d{2}/,
    "an instrument that cannot answer must not answer: a guessed minute sends a reader to wait for a "
    + "return that is not coming (api-pool.ts's own rule)");
});

test("#1969: the fingerprint is a FINGERPRINT -- it recognises GitHub's wording and nothing else", () => {
  assert.equal(looksPoolRefused("API rate limit already exceeded for user ID 46429371."), true);
  assert.equal(looksPoolRefused("You have exceeded a secondary rate limit"), true,
    "a secondary limit is also the credential refusing, not this pull request");
  assert.equal(looksPoolRefused("Could not resolve to a PullRequest with the number 1958."), false);
  assert.equal(looksPoolRefused("gh: HTTP 502"), false);
  assert.equal(looksPoolRefused(null), false, "and an absent message is not a pool refusal");
});

test("#1969: a pool with budget LEFT is reported as possibly SECONDARY -- the number is never dressed "
  + "up as an exhausted primary pool", () => {
  const said = refusalScope({
    number: "1958", poolRefused: true,
    pool: { remaining: 4_812, limit: 5_000, used: 188, resetInMinutes: 12,
      resource: "graphql", resetAt: "2026-09-22T19:13:44.000Z" },
  });
  assert.match(said, /SECONDARY limit/);
  assert.match(said, /4812 remaining/);
});

const GREEN = [{ name: "gate", status: "COMPLETED", conclusion: "SUCCESS" }];
const REQUIRED = ["gate"];

test("#1969: the gate's candidate filter is green, unheld and non-draft -- answered from the list it "
  + "already holds, which is what makes the queue read CONDITIONAL", () => {
  const prs = [
    { number: 1958, isDraft: false, labels: [], statusCheckRollup: GREEN },
    { number: 1949, isDraft: false, labels: [{ name: "session:worker-capture" }], statusCheckRollup: GREEN },
    { number: 1900, isDraft: true, labels: [], statusCheckRollup: GREEN },
    { number: 1901, isDraft: false, labels: [{ name: "hold:ceo" }], statusCheckRollup: GREEN },
    { number: 1902, isDraft: false, labels: [], statusCheckRollup: [{ name: "gate", status: "COMPLETED", conclusion: "FAILURE" }] },
    { number: 1903, isDraft: false, labels: [], statusCheckRollup: [{ name: "gate", status: "IN_PROGRESS" }] },
  ];
  assert.deepEqual(greenUnheldPrNumbers(prs, REQUIRED), [1949, 1958],
    "a held PR is refused by the SAME predicate arm-pr and the sweep use (#645), a draft cannot be "
    + "armed at all, a red one is pr-checks-failing's, and a running one is not an answer yet");
  assert.deepEqual(greenUnheldPrNumbers([], REQUIRED), [],
    "POSITIVE CONTROL for the emptiness above: no candidates means no queue read is made at all");
});

test("#1969: a red NON-required check does not hide a stranded PR -- the outage itself reddens `sweep` "
  + "on every pull request it strands", () => {
  const prs = [{ number: 1958, isDraft: false, labels: [], statusCheckRollup: [
    { name: "gate", status: "COMPLETED", conclusion: "SUCCESS" },
    { name: "sweep", status: "COMPLETED", conclusion: "FAILURE" },
  ] }];
  assert.deepEqual(greenUnheldPrNumbers(prs, REQUIRED), [1958],
    "`gate` is the one required context on main, so this PR merges the moment something arms it");
  assert.deepEqual(greenUnheldPrNumbers(prs, null), [],
    "and with the required set UNREADABLE it counts every check, which is the existing fail-open rule "
    + "rather than a new one -- stated so the difference is deliberate");
});

test("#1969 ACCEPTANCE: the predicate is armedFromApi's THREE states, so a QUEUED PR is armed although "
  + "its autoMergeRequest reads null", () => {
  const nodes = [
    { number: 1958, isDraft: false, merged: false, autoMergeRequest: null, mergeQueueEntry: null },
    { number: 1949, isDraft: false, merged: false, autoMergeRequest: null,
      mergeQueueEntry: { state: "AWAITING_CHECKS" } },
    { number: 1940, isDraft: false, merged: false, autoMergeRequest: { enabledAt: "2026-09-22T18:00:00Z" },
      mergeQueueEntry: null },
  ];
  const run = () => JSON.stringify(nodes);
  assert.deepEqual(readUnarmed([1958, 1949, 1940], run), [1958],
    "ceo's ruling: the predicate is NOT `autoMergeRequest == null` -- a queued PR reads null (#1729/#2004)");
});

/** A queue read the host refuses for its rate limit: it throws rather than answering. */
const rateLimitedRead = () => { throw new Error("GraphQL: API rate limit already exceeded"); };

test("#1969: a refused queue read is `null`, never an empty all-clear -- and a candidate the query did "
  + "not return is dropped rather than reported", () => {
  assert.equal(readUnarmed([1958], rateLimitedRead), null, "#1286's rule: refused is not empty");
  assert.equal(readUnarmed([1958], () => "not json at all"), null);
  assert.equal(readUnarmed([1958], () => JSON.stringify({ message: "nope" })), null,
    "a shape that is not a node array is refused, not iterated");
  assert.deepEqual(readUnarmed([1958], () => JSON.stringify([])), [],
    "a candidate the read did not cover is UNKNOWN: reporting it would wake somebody to arm a pull "
    + "request nothing looked at");
  assert.deepEqual(readUnarmed([], rateLimitedRead), [],
    "and with no candidates the read is never made, so it cannot be refused");
});

test("#1969 ACCEPTANCE: the order names every stranded PR, goes to product-manager, and is keyed on the "
  + "SET so it clears itself", () => {
  const [order] = greenUnarmedOrders([1958, 1949]);
  assert.equal(order.session, "product-manager", "routing: first reader for the queue and merge close-outs");
  assert.equal(order.cause, "pr-green-unarmed");
  assert.ok(CAUSES.includes("pr-green-unarmed"), "or worker-profile refuses it at run time");
  assert.match(order.prompt, /#1958, #1949/, "both, by number -- the shape is the finding");
  assert.match(order.prompt, /SCOPE/,
    "it points at arm-pr's own scope line, which is the one place that says whether this is one PR or all");
  assert.equal(order.causeKey, "product-manager/pr-green-unarmed/1958.1949",
    "keyed on the SET (fleetBatchOrders' rule): a count would collide two different pairs of PRs");
  assert.notEqual(greenUnarmedOrders([1958, 1949])[0].causeKey, greenUnarmedOrders([1958, 1940])[0].causeKey,
    "MUTATION TARGET: two different pairs of the same size must not share a key, or the second is "
    + "swallowed by the wake ledger's dedupe");
});

test("#1969: no order for a refused read and none for an empty one -- the two silences are different "
  + "states and neither may invent an alarm", () => {
  assert.deepEqual(greenUnarmedOrders(null), [], "refused: nothing is known, so nothing is claimed");
  assert.deepEqual(greenUnarmedOrders([]), [], "empty: every green unheld PR is armed, which is healthy");
});
