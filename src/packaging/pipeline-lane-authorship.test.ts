// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh
/**
 * Every `gh` call in this file is a fixture on the fake code host: nothing here may run a real `gh`.
 */
import { afterEach, test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { laneLabelsFor } from "../row-file/title-kind-and-label-refusals.ts";
import { laneAuthorshipRefusal, ownsReviewOnlyLane, reviewOnlyPathsIn, authorshipVerdict, ROLE_LOGIN, APP_ROLE_LANE_OWNER } from "../ownership/lane-ownership.ts";
import { GITHUB_ROLES } from "../host/host-config.ts";
import { runArmPr, EXIT, deliberateMarker } from "../pulls/arm-pr-program.ts";
import { deliberateRefusalVerdict } from "../decisions/deliberate-refusal.ts";
import { mergeSafetyVerdict } from "../pulls/merge-guard.ts";
import { forgetActivation, substituteCodeHost } from "../plugins/active.ts";
import { createFakeCodeHost } from "../plugins/fakes/code-host.ts";
import { fakeRow } from "../plugins/fakes/code-host-rows.ts";
import { fakePull } from "../plugins/fakes/pulls/code-host-pulls.ts";
import { main, EXIT_NOTHING_SENT, loginThrough } from "../pulls/pr-open.ts";
import { testEach } from "../lib/test-each.ts";
import { compareCodeUnits } from "../lib/code-unit-order.ts";
import type { ArmedControl, FakeHostHolder, LoginReadingCase, LoginReader, CannotSayVerdict } from "./pipeline-lane-authorship.types.ts";

/** The fake code host the current test answers from; a new one is made before each test. */
const fakeHost: FakeHostHolder = { current: createFakeCodeHost() };
beforeEach(() => { fakeHost.current = createFakeCodeHost(); substituteCodeHost(fakeHost.current); });

const LEADS = "a11ign-ai-leads";
const WORKERS = "a11ign-ai-workers";
const WORKFLOW = ".github/workflows/ci.yml";
const CARVED_OUT = ".github/workflows/consumer-gate.yml";

const PIPELINE = { lane: "the pipeline", owner: "ceo", branchPrefixes: ["ceo/"], paths: [".github/workflows/"],
  why: "trunk health", except: [CARVED_OUT], reviewOnly: true };
const DOCS = { lane: "docs", owner: "pm", branchPrefixes: ["pm/"], paths: ["docs/"], why: "docs" };
/**
 * The lane data is built here, never read from the project's `docs/lane-ownership.json`: a test that read it would pass or fail on whether the project had merged its `reviewOnly` field.
 */
const LANES = { lanes: [PIPELINE] };


test("#3254 (1): a Region whose only lane-matching paths are in .github/workflows/ derives lane:any", () => {
  assert.deepEqual(laneLabelsFor([WORKFLOW], LANES), ["lane:any"]);
  assert.deepEqual(laneLabelsFor([WORKFLOW, ".github/workflows/release.yml"], LANES), ["lane:any"]);
  assert.deepEqual(laneLabelsFor([".github/workflows/"], LANES), ["lane:any"], "a directory entry too (#941's shape)");
});

test("#3254 (1): a Region touching the pipeline AND another lane keeps the OTHER lane's label, and only that", () => {
  assert.deepEqual(laneLabelsFor([WORKFLOW, "docs/README.md"], { lanes: [PIPELINE, DOCS] }), ["lane:pm"]);
});

test("#3254 (1): consumer-gate.yml still derives nothing for the pipeline", () => {
  assert.deepEqual(laneLabelsFor([CARVED_OUT], LANES), ["lane:any"]);
  assert.deepEqual(laneLabelsFor([CARVED_OUT, "docs/README.md"], { lanes: [PIPELINE, DOCS] }), ["lane:pm"]);
});

test("#3254 (1) POSITIVE CONTROL: the SAME lane WITHOUT reviewOnly still derives lane:<owner> -- the flag is what moved it, "
  + "so a lane that really is the owner's alone is not silently opened", () => {
  const { reviewOnly: _dropped, ...ownerOnly } = PIPELINE;
  assert.deepEqual(laneLabelsFor([WORKFLOW], { lanes: [ownerOnly] }), ["lane:ceo"]);
  assert.equal(_dropped, true, "the control really did remove the flag");
});

test("#3254 (2): the owner's login authoring a PR that touches a non-carved-out lane path is refused, naming the row and the ruling", () => {
  const refusal = laneAuthorshipRefusal({ author: LEADS, files: ["README.md", WORKFLOW], lanes: LANES });
  assert.ok(refusal, "the leads login is refused");
  assert.match(refusal, /#3254/);
  assert.match(refusal, /#1756 Ruling item 7/);
  assert.match(refusal, /\.github\/workflows\/ci\.yml/, "it names the path that did it");
  assert.ok(ROLE_LOGIN.ceo.includes(LEADS), "ceo's login is the one the org's leads session acts as");
});

test("#3254 (3) POSITIVE CONTROLS, each its own case: the same PR from the workers login is NOT refused", () => {
  assert.equal(laneAuthorshipRefusal({ author: WORKERS, files: [WORKFLOW], lanes: LANES }), null);
});

test("#3254 (3): a leads PR touching ONLY consumer-gate.yml is NOT refused", () => {
  assert.equal(laneAuthorshipRefusal({ author: LEADS, files: [CARVED_OUT], lanes: LANES }), null);
});

test("#3254 (3): a leads PR touching ONLY non-lane paths is NOT refused", () => {
  assert.equal(laneAuthorshipRefusal({ author: LEADS, files: ["README.md", "docs/x.md"], lanes: LANES }), null);
});

test("#3254 (3): a lane WITHOUT reviewOnly refuses nobody -- the refusal is the ruling's, not every lane's", () => {
  const { reviewOnly: _flag, ...ownerOnly } = PIPELINE;
  assert.equal(laneAuthorshipRefusal({ author: LEADS, files: [WORKFLOW], lanes: { lanes: [ownerOnly] } }), null);
  assert.equal(_flag, true);
});

test("#3254: no lanes file (an outside contributor's checkout) and no author each answer null, not a refusal and not a throw", () => {
  assert.equal(laneAuthorshipRefusal({ author: LEADS, files: [WORKFLOW], lanes: null }), null);
  assert.equal(laneAuthorshipRefusal({ author: null, files: [WORKFLOW], lanes: LANES }), null);
  assert.equal(ownsReviewOnlyLane(LEADS, null), false);
  assert.deepEqual(reviewOnlyPathsIn([WORKFLOW], null), []);
});

test("#3254 (3), THE ABSENCE OF AN OVERRIDE IS ASSERTED: no spelling of one changes the answer for the leads login", () => {
  const spellings = [
    { body: "Lane-exception: pipeline -- assigned by ceo, because the queue is stalled" },
    { laneException: "ceo", override: true, force: true, skip: true },
    { labels: ["lane:any", "lane-exception", "override"], body: "Outside-Region: .github/workflows/ci.yml — deliberate" },
  ];
  for (const extra of spellings) {
    const refusal = laneAuthorshipRefusal({ author: LEADS, files: [WORKFLOW], lanes: LANES, ...extra } as never);
    assert.ok(refusal, `still refused with ${JSON.stringify(extra)}`);
  }
});

afterEach(() => forgetActivation());

function assertArmRefusedWithoutOverride(body: string): void {
  const out = driveArm({ author: LEADS, files: [WORKFLOW], body, labels: ["lane:any", "lane-exception", "override"] });
  assert.equal(out.code, EXIT.REFUSED, body);
  assert.equal(out.merged, false, body);
}

/**
 * The `run` of a test that must not reach the caller's run: every call throws.
 * @param arguments_ the arguments of the call that must not be made
 */
const refusedRun = (arguments_: string[]): string => {
  throw new Error(`a read that has moved into the code host reached the caller's run: ${arguments_.join(" ")}`);
};

/**
 * Drives `runArmPr` for pull request 7 by `given.author` touching `given.files`, on the fake code host's world, with the one row it closes.
 * The deliberate verdict stands in for a11ign's `deliberateRefusals` job, the head-against-tip rule that both unattended doors ask.
 * `arm-pr` is the door a bare `gh pr create` cannot walk around, because CI runs it on the PR's own event; `auto-arm-sweep` asks the same predicate.
 * No override exists: a body line, a label or an argument leaves its refusal where it was.
 * @param given the pull request's author, files, body, labels, lanes and tip
 * @param given.author the login the pull request is opened as
 * @param given.files the paths the pull request changes
 * @param given.body the pull request's body, `Closes #1` by default
 * @param given.labels the labels on the pull request
 * @param given.lanes the lane file arm-pr reads, or null for none
 * @param given.tip the branch's real tip commit, which the recorded head must match
 */
function driveArm({ author, files, body = "Closes #1", labels = [] as string[], lanes = LANES, tip = "abc123" }: {
  author: string; files: string[]; body?: string; labels?: string[]; lanes?: typeof LANES | null; tip?: string }) {
  const host = createFakeCodeHost();
  const { rowsWorld: world } = host;
  world.repo = "a11ign/a11ign";
  world.rows.set(1, fakeRow(world, 1));
  const pull = fakePull(world, 7, { body, labels, author, headRefName: "agent/lane-7", headRefOid: "abc123", files });
  substituteCodeHost(host);
  const said: string[] = [];
  const deliberate: typeof deliberateRefusalVerdict = () => {
    const safety = mergeSafetyVerdict({ pr: { number: 7, state: "open", headRefOid: "abc123" }, branchTip: tip, prLabels: labels });
    return safety.code === 0 ? { kind: "clear" } : { kind: safety.code === 1 ? "refused" : "cannot-ask", why: safety.reasons.join("\n") };
  };
  const code = runArmPr({ argv: ["--pr=7", "--repo=a11ign/a11ign"], env: {}, run: refusedRun, sleep: () => "ok" as const,
    log: (line: string) => { said.push(line); }, error: (line: string) => { said.push(line); }, lanes, deliberate });
  return { code, said: said.join("\n"), merged: pull.armed, comments: pull.comments, world };
}

test("#3254 (2): arm-pr REFUSES a leads-login PR touching the pipeline -- exit REFUSED, no merge call, names the row and the ruling", () => {
  const out = driveArm({ author: LEADS, files: ["README.md", WORKFLOW] });
  assert.equal(out.code, EXIT.REFUSED);
  assert.equal(out.merged, false, "nothing was armed");
  assert.match(out.said, /#3254/);
  assert.match(out.said, /#1756 Ruling item 7/);
});

test("#3254 (3): arm-pr takes NO override -- a Lane-exception line, an Outside-Region line and every label leave it refused", () => {
  const bodies = ["Closes #1\n\nLane-exception: pipeline -- ceo assigned this", "Closes #1\nOutside-Region: .github/workflows/ci.yml — deliberate",
    "Closes #1\n\nOverride: yes"];
  for (const body of bodies) assertArmRefusedWithoutOverride(body);
});

function assertArmedAsControl(control: ArmedControl): void {
  const out = driveArm(control);
  assert.equal(out.merged, true, `armed: ${JSON.stringify(control)}\n${out.said}`);
  assert.notEqual(out.code, EXIT.REFUSED, JSON.stringify(control));
}

test("#3254 (3) POSITIVE CONTROLS at arm-pr: the workers login, a consumer-gate-only PR and a non-lane PR from the leads login ARE armed", () => {
  for (const control of [{ author: WORKERS, files: [WORKFLOW] }, { author: LEADS, files: [CARVED_OUT] },
    { author: LEADS, files: ["README.md"] }]) assertArmedAsControl(control);
});

test("#3254: a file list that cannot be read is CANNOT_ASK for the leads login -- never 'clear' -- and costs every OTHER author no call", () => {
  const host = createFakeCodeHost();
  substituteCodeHost(host);
  const { rowsWorld: world } = host;
  const never = (arguments_: string[]): string => { throw new Error(`the code host answers; no gh is run (${arguments_.join(" ")})`); };
  world.failures.set("pullFilenamesOf", new Error("HTTP 502"));
  const failing = authorshipVerdict({ number: "7", repo: "a11ign/a11ign", author: LEADS, lanes: LANES, run: never });
  assert.equal(failing.kind, "cannot-ask");
  assert.match((failing as CannotSayVerdict).why, /could not read #7's changed files: HTTP 502/);
  assert.deepEqual(world.calls, [], "the refused read is the code host's, refused before it was made");
  world.failures.clear();
  world.tail.readouts.pulls.set("a11ign/a11ign#7", { title: "", body: "", additions: 0, deletions: 0, files: [WORKFLOW] });
  assert.equal(authorshipVerdict({ number: "7", repo: "a11ign/a11ign", author: LEADS, lanes: LANES, run: never }).kind, "refused", "CONTROL: the same read, answered, refuses the leads login");
  const before = world.calls.length;
  const workers = authorshipVerdict({ number: "7", repo: "a11ign/a11ign", author: WORKERS, lanes: LANES, run: never });
  assert.deepEqual(workers, { kind: "clear" });
  assert.equal(world.calls.length, before, "the workers login's PR read no file list");
});

test("#3254: a HELD PR is not armed and is not refused -- the refusal speaks only when the run was about to arm", () => {
  const out = driveArm({ author: LEADS, files: [WORKFLOW], labels: ["hold:worker-1"] });
  assert.equal(out.merged, false);
  assert.equal(out.code, EXIT.DONE);
  assert.doesNotMatch(out.said, /Ruling item 7/);
});

const ARGS = ["--head", "agent/x", "--body", "Acceptance:\n```bash\ntrue\n```\nCloses: none — a test"];

function assertManagerLoginRefusedAtPrOpen(login: string): void {
  asLogin(login);
  const out = drivePrOpen([WORKFLOW], () => loginThrough(NO_PROGRAM));
  assert.equal(out.code, EXIT_NOTHING_SENT, login);
  assert.deepEqual(out.sent, []);
  assert.match(out.said, /#1756 Ruling item 7/, login);
}

/**
 * `main` for `create` over a diff of `files`, as `login`, reporting the exit code and whether anything was SENT.
 * `main` checks authorship before the body, so a bare body that fails acceptance later leaves the authorship refusals as the only ones that can appear.
 * @param files the paths the diff changes
 * @param login reads the identity the diff is opened as
 */
function drivePrOpen(files: string[], login: LoginReader) {
  const sent: string[][] = [];
  const error: string[] = [];
  const git = (arguments_: string[]) => {
    if (arguments_[0] === "diff") return files.join("\0");
    if (arguments_[0] === "rev-parse" && arguments_[1] === "--abbrev-ref") return "agent/x";
    return "abc123";
  };
  const code = main(["create", ...ARGS], { git, login, lanes: LANES, run: (a) => { sent.push(a); },
    runAcceptance: () => 0, runMutation: () => 0, owner: () => null, out: () => {}, err: (line) => { error.push(line); } });
  return { code, sent, said: error.join("") };
}

test("#3254 (2): pr-open REFUSES a leads-login create touching the pipeline, before anything is sent", () => {
  const out = drivePrOpen([WORKFLOW], () => LEADS);
  assert.equal(out.code, EXIT_NOTHING_SENT);
  assert.deepEqual(out.sent, []);
  assert.match(out.said, /#3254/);
  assert.match(out.said, /#1756 Ruling item 7/);
});

test("#3254 (3) POSITIVE CONTROLS at pr-open: workers login, consumer-gate-only and non-lane diffs are not refused for authorship", () => {
  for (const [files, login] of [[[WORKFLOW], WORKERS], [[CARVED_OUT], LEADS], [["README.md"], LEADS]] as const) {
    const out = drivePrOpen([...files], () => login);
    assert.doesNotMatch(out.said, /Ruling item 7/, `${files} as ${login}`);
  }
});

test("#3254: pr-open asks `gh api user` ONLY when the diff touches a review-only lane -- an ordinary PR costs no call", () => {
  let asked = 0;
  drivePrOpen(["README.md"], () => { asked += 1; return LEADS; });
  assert.equal(asked, 0);
  drivePrOpen([WORKFLOW], () => { asked += 1; return WORKERS; });
  assert.equal(asked, 1);
});

test("#3254: a login pr-open cannot read REFUSES a pipeline diff -- unreadable is not 'not the leads login'", () => {
  const out = drivePrOpen([WORKFLOW], () => { throw new Error("HTTP 401"); });
  assert.equal(out.code, EXIT_NOTHING_SENT);
  assert.deepEqual(out.sent, []);
  assert.match(out.said, /could not say who is opening it/);
});

const BOT = "a11ign-workers[bot]";
const ACCESS_403 = "`gh api user`: gh: Resource not accessible by integration (HTTP 403)";

/** The runner `loginThrough` is handed: the fake code host's rows ignore it, and a program here would be a read made past them. */
const NO_PROGRAM = (): string => { throw new Error("the code host's rows answer the login; no program is run here"); };
/**
 * Sets the login the fake code host says `gh` authors as.
 * @param login the login the code host will answer with
 */
const asLogin = (login: string): void => { fakeHost.current.rowsWorld.tail.pullwork.login = login; };
/**
 * No read can say the login, for these reasons.
 * @param failures one message per read that could not say it, as the code host answers them
 */
const unreadable = (...failures: string[]): void => { fakeHost.current.rowsWorld.tail.pullwork.login = null; fakeHost.current.rowsWorld.tail.pullwork.loginFailures = failures; };

test("#811 (1): an installation token's identity opening a diff into .github/workflows/ is NOT refused", () => {
  asLogin(BOT);
  let asked = 0;
  const out = drivePrOpen([WORKFLOW], () => { asked += 1; return loginThrough(NO_PROGRAM); });
  assert.equal(asked, 1, "the identity was read");
  assert.doesNotMatch(out.said, /Ruling item 7|could not say who|review-only lane/);
});

testEach("#811 (3): an identity NEITHER read answers is refused -- the 403 is named, and the refusal is #3254's", [
  {
    name: "POSITIVE CONTROL: the leads login, read through the SAME fallback, is still refused",
    login: LEADS,
    says: [{ pattern: /#1756 Ruling item 7/ }],
  },
  {
    name: "the viewer throws",
    failures: [ACCESS_403, "the GraphQL `viewer` read: HTTP 502"],
    says: [
      { pattern: /could not say who is opening it/ },
      { pattern: /Resource not accessible by integration \(HTTP 403\)/, message: "the first failure's own words, not just `Command failed`" },
      { pattern: /the GraphQL `viewer` read: HTTP 502/, message: "and the second's" },
    ],
  },
  {
    name: "the viewer answers nothing",
    failures: [ACCESS_403, "the GraphQL `viewer` read answered no login"],
    says: [
      { pattern: /could not say who is opening it/ },
      { pattern: /Resource not accessible by integration \(HTTP 403\)/, message: "the first failure's own words, not just `Command failed`" },
      { pattern: /the GraphQL `viewer` read answered no login/, message: "and the second's" },
    ],
  },
], (testCase: LoginReadingCase) => {
  if (testCase.login === undefined) {unreadable(...(testCase.failures ?? []));}
  else {asLogin(testCase.login);}
  const out = drivePrOpen([WORKFLOW], () => loginThrough(NO_PROGRAM));
  assert.equal(out.code, EXIT_NOTHING_SENT);
  assert.deepEqual(out.sent, []);
  for (const s of testCase.says) assert.match(out.said, s.pattern, s.message);
});

test("#811 (4): the login the code host says is the login `loginThrough` answers, and the role is not asked when it says one", () => {
  asLogin(WORKERS);
  assert.equal(loginThrough(NO_PROGRAM), WORKERS);
  assert.equal(loginThrough(NO_PROGRAM, "managers"), WORKERS, "a role is the fallback of a login nobody can say, never an override of one");
});

const MANAGERS_BOT = "a11ign-managers[bot]";
/** The managers App's login as a GraphQL `Bot` author spells it, without the suffix. */
const MANAGERS_BARE = "a11ign-managers";

test("#816 (1): the managers App's login, in each spelling, authoring into .github/workflows/ is refused at pr:open", () => {
  for (const login of [MANAGERS_BOT, MANAGERS_BARE]) assertManagerLoginRefusedAtPrOpen(login);
});

test("#816 (2): the same spellings are refused by the predicate and the workers' bot is not", () => {
  for (const login of [MANAGERS_BOT, MANAGERS_BARE]) {
    assert.ok(laneAuthorshipRefusal({ author: login, files: [WORKFLOW], lanes: LANES }), login);
    assert.equal(laneAuthorshipRefusal({ author: login, files: [CARVED_OUT], lanes: LANES }), null, login);
  }
  for (const login of [BOT, "a11ign-workers", "a11ign-scheduler[bot]"]) {
    assert.equal(laneAuthorshipRefusal({ author: login, files: [WORKFLOW], lanes: LANES }), null, login);
  }
});

function assertRoleOwnsItsBotLogin(role: string, owner: (typeof APP_ROLE_LANE_OWNER)[keyof typeof APP_ROLE_LANE_OWNER]): void {
  const bot = `a11ign-${role}[bot]`;
  const isOwned = Object.values(ROLE_LOGIN).some((logins) => logins.includes(bot));
  assert.equal(isOwned, owner !== null, `${role}: ${bot}`);
  if (owner !== null) assert.ok(ROLE_LOGIN[owner].includes(bot), `${role} -> ${owner}`);
}

test("#816 (3): every App role is accounted for -- its bot login owns a role in ROLE_LOGIN, or is declared not to", () => {
  assert.deepEqual(Object.keys(APP_ROLE_LANE_OWNER).toSorted(compareCodeUnits), [...GITHUB_ROLES].toSorted(compareCodeUnits), "a new App role must be listed");
  for (const [role, owner] of Object.entries(APP_ROLE_LANE_OWNER)) assertRoleOwnsItsBotLogin(role, owner);
});

/** The managers App's login in the spelling `gh pr list --json author` gives it. */
const MANAGERS_APP = "app/a11ign-managers";

test("#796 (1): `app/a11ign-managers` is the owner's login too -- refused by the predicate, and `ownsReviewOnlyLane` is true for all four spellings", () => {
  assert.ok(laneAuthorshipRefusal({ author: MANAGERS_APP, files: [WORKFLOW], lanes: LANES }));
  assert.equal(laneAuthorshipRefusal({ author: MANAGERS_APP, files: [CARVED_OUT], lanes: LANES }), null);
  assert.deepEqual([LEADS, MANAGERS_BOT, MANAGERS_BARE, MANAGERS_APP].map((a) => ownsReviewOnlyLane(a, LANES)), [true, true, true, true]);
  assert.ok(ROLE_LOGIN.ceo.includes(MANAGERS_APP));
});

test("#796 (2): a login NEITHER read answers, with a role the wrapper declares, is decided by the role -- a manager is refused, a worker is not", () => {
  unreadable(ACCESS_403, "the GraphQL `viewer` read: gh: Resource not accessible by integration (HTTP 403)");
  const managers = drivePrOpen([WORKFLOW], () => loginThrough(NO_PROGRAM, "managers"));
  assert.equal(managers.code, EXIT_NOTHING_SENT);
  assert.deepEqual(managers.sent, []);
  assert.match(managers.said, /#1756 Ruling item 7/, "the lane check decided, not the could-not-say refusal");
  assert.doesNotMatch(managers.said, /could not say who is opening it/);

  for (const role of ["workers", "scheduler", "reviewer"]) {
    const out = drivePrOpen([WORKFLOW], () => loginThrough(NO_PROGRAM, role));
    assert.doesNotMatch(out.said, /Ruling item 7|could not say who is opening it/, role);
  }
});

function assertNoIdentityRefusedWhenUnreadable(role: string | undefined): void {
  unreadable(ACCESS_403, "the GraphQL `viewer` read: gh: Resource not accessible by integration (HTTP 403)");
  assert.throws(() => loginThrough(NO_PROGRAM, role), /`gh api user`: .*403\); the GraphQL `viewer` read: .*403/, String(role));
  const out = drivePrOpen([WORKFLOW], () => loginThrough(NO_PROGRAM, role));
  assert.match(out.said, /could not say who is opening it/, String(role));
}

test("#796 (3): no role, or a role the wrapper does not declare, is no identity -- unreadable still REFUSES, naming both failures", () => {
  for (const role of [undefined, "", "root", "constructor", "app:managers"]) assertNoIdentityRefusedWhenUnreadable(role);
});

test("#796 (4): a read that DOES answer outranks the role -- the role is asked only when both reads failed", () => {
  asLogin(BOT);
  assert.equal(loginThrough(NO_PROGRAM, "managers"), BOT, "the viewer's login, not the role's");
});

test("#796 (5): `app:<role>` owns only the lane its role's App is declared to; an `app:` that names no role owns nothing", () => {
  assert.deepEqual(["app:managers", "app:workers", "app:reviewer", "app:scheduler", "app:", "app:root", "app:constructor"]
    .map((a) => ownsReviewOnlyLane(a, LANES)), [true, false, false, false, false, false, false]);
});

function assertManagerAuthorArmRefused(author: string): void {
  const out = driveArm({ author, files: [WORKFLOW] });
  assert.equal(out.code, EXIT.REFUSED, author);
  assert.equal(out.merged, false, author);
}

test("#816: arm-pr refuses the managers App's login in both spellings, and arms the workers' bot", () => {
  for (const author of [MANAGERS_BOT, MANAGERS_BARE]) assertManagerAuthorArmRefused(author);
  assert.equal(driveArm({ author: BOT, files: [WORKFLOW] }).merged, true);
});

test("#1501: arm-pr REFUSES to arm an org PR whose head is not the branch tip -- no merge call, and the job's reason", () => {
  const stale = driveArm({ author: WORKERS, files: ["README.md"], tip: "def456" });
  assert.equal(stale.merged, false, stale.said);
  assert.equal(stale.code, EXIT.DONE);
  assert.match(stale.said, /GITHUB'S HEAD IS NOT THE BRANCH TIP/);
  const body = stale.comments[0];
  assert.ok(body !== undefined, "the refusal is said where the author looks");
  assert.ok(body.startsWith(deliberateMarker("GITHUB'S HEAD IS NOT THE BRANCH TIP: GitHub recorded abc123, the branch's real tip is def456.\n  Every check below belongs to the recorded head, which is not the commit that would actually merge.\n  Re-push the branch so GitHub picks up the real tip, then ask again.")), body);
  assert.notEqual(deliberateMarker("a"), deliberateMarker("b"), "a changed reason is said afresh");
  assert.equal(driveArm({ author: WORKERS, files: ["README.md"] }).merged, true, "the same PR with its tip recorded arms");
});

test("#1501: a PR by no org identity is not asked about its head -- the refusal never reaches an outside contributor", () => {
  const asked: string[][] = [];
  const verdict = deliberateRefusalVerdict({ number: 7, repo: "a11ign/a11ign", author: "an-outside-contributor", run: (arguments_) => { asked.push(arguments_); throw new Error("must not be asked"); } });
  assert.deepEqual(verdict, { kind: "clear" });
  assert.deepEqual(asked, [], "no tip, no pull request and no file list was read for it");
});
