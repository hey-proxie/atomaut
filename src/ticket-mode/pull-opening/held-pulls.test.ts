/**
 * `pr:open --hold` (HEY-561): a run opens its pull request as a draft with its reason, holds one it has open, and can do nothing else with the hold.
 */
import assert from "node:assert/strict";
import { appendFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";

import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { forgetActivation, substituteCodeHost } from "../../plugins/active.ts";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import { REPO } from "../../project/project-identity.ts";
import { EXIT_LANDED_THEN_FAILED, EXIT_NOTHING_SENT, EXIT_USAGE, main } from "../../pulls/pr-open.ts";
import { HELD_PULLS_FILE } from "../worker-files/run-file-names.ts";
import type { Scene } from "./held-pulls.test.types.ts";
import { appendHeldPull, bodyWithHold, heldUrls, holdReasonRefusal, readHeldPulls } from "./held-pulls.ts";
import { defaultHoldHost } from "./hold-host.ts";
import type { HeldPullView, HoldHost } from "./hold-pull.types.ts";
import { ACCEPTANCE, BODY, BRANCH, CHANGED, gitFor, ticket } from "./pr-open-ticket-fixture.ts";

const URL = `https://github.com/${REPO}/pull/12`;
const HELD_LINE = "Held until the owner releases it: the migration has run";

const folder = { path: "" };

beforeEach(() => {
  substituteCodeHost(createFakeCodeHost());
  folder.path = temporaryDirectory("held-pulls-");
});
afterEach(() => {
  forgetActivation();
  rmSync(folder.path, { recursive: true, force: true });
});

const view = (over: Partial<HeldPullView> = {}): HeldPullView => ({ url: URL, headRefName: BRANCH, state: "OPEN", body: "What it does.\n", ...over });

const create = (over: Scene = {}, flags: string[] = ["--hold", "the migration has run"]) => invoke(["create", "--body", BODY, "--title", "t", ...flags], over);
const editHold = (over: Scene = {}, flags: string[] = []) => invoke(["edit", "12", "--hold", "the migration has run", ...flags], over);

/** `main` with `argv`, and what the run sent and said, over `scene`: its code host answers `shown` and records what it is asked, `host` replaces calls of it and `over` seams of `main`. */
function invoke(argv: string[], scene: Scene = {}) {
  const { shown = view(), host = {}, over = {} } = scene;
  const sent: string[][] = [];
  const asked: string[] = [];
  const said: string[] = [];
  const holdHost: HoldHost = {
    view: (selector, repository) => { asked.push(`view ${selector} ${repository}`); return shown; },
    draft: (repository, number) => { asked.push(`draft ${repository}#${number} recorded=${heldUrls(readHeldPulls(folder.path)).length}`); },
    ...host,
  };
  const code = main({ argv, dependencies: {
    ticket: ticket({ runDirectory: folder.path }), git: gitFor(), run: (sentArguments) => { sent.push(sentArguments); }, runAcceptance: () => 0, readFile: () => ACCEPTANCE,
    rootFiles: new Set<string>(), lanes: { lanes: [] }, login: () => "a11ign-ai-workers", prHead: () => ({ ref: BRANCH, oid: "abc1234" }),
    out: (line) => { said.push(line); }, err: (line) => { said.push(line); }, holdHost, ...over,
  } });
  return { code, sent, asked, said: said.join(""), recorded: readHeldPulls(folder.path).pulls.get(URL) };
}

const bodyOf = (argv: string[]): string => argv[argv.indexOf("--body") + 1];

/** A create with `--hold`, on a machine that opens ready or not as `readyRun` says. */
function opensHeld(readyRun: "ready" | "drafts") {
  rmSync(join(folder.path, HELD_PULLS_FILE), { force: true });
  const result = create({ over: { ticket: ticket({ readyRun: readyRun === "ready", runDirectory: folder.path }) } });
  assert.equal(result.code, 0, result.said);
  assert.equal(result.sent.length, 1);
  assert.deepEqual(result.sent[0].filter((argument) => argument === "--draft"), ["--draft"]);
  assert.ok(result.sent[0].every((argument) => !argument.startsWith("--hold")), "gh is never given --hold");
  assert.ok(bodyOf(result.sent[0]).includes(HELD_LINE));
  assert.deepEqual([result.recorded?.held, result.recorded?.reason, result.recorded?.who], [true, "the migration has run", null]);
  assert.deepEqual(result.asked, [`view ${BRANCH} ${REPO}`]);
}

test("HEY-561: create --hold opens a draft with the reason in its body and records it, on a machine that opens ready and on one that opens drafts", () => {
  opensHeld("ready");
  opensHeld("drafts");
  assert.equal(readHeldPulls(folder.path).pulls.size, 1);
});

test("HEY-561: a --draft already given is sent once, and --hold=<reason> is the same as --hold <reason>", () => {
  const result = create({ over: { ticket: ticket({ readyRun: false, runDirectory: folder.path }) } }, ["--draft", "--hold=the migration has run"]);
  assert.equal(result.code, 0, result.said);
  assert.equal(result.sent[0].filter((argument) => argument === "--draft").length, 1);
  assert.equal(result.recorded?.reason, "the migration has run");
});

/** A create with `--hold` and `reason`, which is refused saying `why`. */
function refusesReason(reason: string, why: RegExp) {
  const result = create({}, ["--hold", reason]);
  assert.equal(result.code, EXIT_USAGE, JSON.stringify(reason));
  assert.match(result.said, why);
  assert.equal(result.sent.length, 0);
  assert.equal(result.recorded, undefined);
}

test("HEY-561: a blank, two-line or overlong reason is refused with nothing sent or recorded", () => {
  for (const [reason, why] of [["", /blank/], ["  ", /blank/], ["a\nb", /one line/], ["x".repeat(301), /over 300/]] as const) refusesReason(reason, why);
  assert.equal(create({}, ["--hold"]).code, EXIT_USAGE, "a flag with no reason");
  assert.equal(holdReasonRefusal("x".repeat(300)), null);
});

test("HEY-561: --hold outside a ticket run is refused, naming Draft-because", () => {
  const result = create({ over: { ticket: undefined } });
  assert.equal(result.code, EXIT_USAGE);
  assert.match(result.said, /Draft-because:/);
  assert.equal(result.sent.length, 0);
});

test("HEY-561: --hold passes no other check: a path outside the Region is still refused, and nothing is recorded", () => {
  const result = create({ over: { git: gitFor({ files: [CHANGED, "src/other.ts"] }) } });
  assert.equal(result.code, EXIT_NOTHING_SENT);
  assert.equal(result.sent.length, 0);
  assert.equal(result.recorded, undefined);
});

test("HEY-561: a create whose address cannot be read back says how to hold it", () => {
  const result = create({ host: { view: () => { throw new Error("no answer"); } } });
  assert.equal(result.code, EXIT_LANDED_THEN_FAILED);
  assert.match(result.said, /pr:open edit <number> --hold/);
});

test("HEY-561: edit --hold holds the run's own pull request: made a draft first, then recorded, then its body told", () => {
  const result = editHold();
  assert.equal(result.code, 0, result.said);
  assert.deepEqual(result.asked, [`view 12 ${REPO}`, `draft ${REPO}#12 recorded=0`]);
  assert.equal(result.recorded?.held, true);
  assert.equal(result.sent.length, 1);
  assert.equal(bodyOf(result.sent[0]), `What it does.\n\n${HELD_LINE}\n`);
});

/** An `edit --hold` over `scene` with `flags`, which is refused saying `why`. */
function refusesEdit(scene: Scene | undefined, flags: string[], why: RegExp) {
  const result = editHold(scene, flags);
  assert.equal(result.code, EXIT_NOTHING_SENT, result.said);
  assert.match(result.said, why);
  assert.ok(result.asked.every((call) => !call.startsWith("draft")));
  assert.equal(result.sent.length, 0);
  assert.equal(result.recorded, undefined);
}

test("HEY-561: edit --hold of another run's, a closed or another repository's pull request is refused and changes nothing", () => {
  const cases: [Scene, string[], RegExp][] = [
    [{ shown: view({ headRefName: "admin/a11-75-other" }) }, [], /not this run's to hold/],
    [{ shown: view({ state: "MERGED" }) }, [], /is merged/],
    [{}, ["--repo", "other/repository"], /only a pull request of this tree's repository/],
    [{ host: { view: () => { throw new Error("404"); } } }, [], /could not be read \(404\)/],
  ];
  for (const [over, flags, why] of cases) refusesEdit(over, flags, why);
  assert.equal(invoke(["edit", "agent/x", "--hold", "why"]).code, EXIT_NOTHING_SENT, "a selector that is no number");
});

/** An `edit --hold` with no body and `flags`, which is refused with nothing asked of the code host. */
function refusesOtherFlags(flags: string[]) {
  const result = editHold({}, flags);
  assert.equal(result.code, EXIT_NOTHING_SENT, flags.join(" "));
  assert.match(result.said, /takes `--repo` and nothing else/);
  assert.deepEqual([result.sent, result.asked, result.recorded], [[], [], undefined]);
}

test("HEY-561: edit --hold with no body passes gh no other flag, and no hold takes -R or -H", () => {
  for (const flags of [["--remove-label", "hold:board"], ["--title", "x"], ["-b", "text"]]) refusesOtherFlags(flags);
  assert.equal(editHold({}, ["--repo", REPO]).code, 0, "the tree's own repository named in full is taken");
  const short = [["-R", "other/repository"], ["-Hother"]].map((flags) => editHold({}, flags));
  assert.deepEqual(short.map(({ code, sent }) => [code, sent.length]), [[EXIT_USAGE, 0], [EXIT_USAGE, 0]]);
});

test("HEY-561: a draft the code host refuses leaves nothing recorded and says what to run again", () => {
  const result = editHold({ host: { draft: () => { throw new Error("not allowed"); } } });
  assert.equal(result.code, EXIT_LANDED_THEN_FAILED);
  assert.match(result.said, /could not be made a draft \(not allowed\).*pr:open edit 12 --hold/);
  assert.equal(result.recorded, undefined);
  assert.equal(result.sent.length, 0);
});

test("HEY-561: edit --hold with a body checks it like any edit, sends it with the reason, and records the hold", () => {
  const result = editHold({}, ["--body", BODY]);
  assert.equal(result.code, 0, result.said);
  assert.ok(bodyOf(result.sent[0]).includes(HELD_LINE));
  assert.ok(result.sent[0].includes("edit") && !result.sent[0].includes("--draft"));
  assert.equal(result.recorded?.held, true);
});

test("HEY-561: a later edit of a held pull request keeps the line, and one of a released pull request does not add it", () => {
  appendHeldPull(folder.path, { url: URL, held: true, reason: "the migration has run", who: null, at: "2026-12-29T00:00:00Z" });
  const held = invoke(["edit", "12", "--body", BODY]);
  assert.equal(held.code, 0, held.said);
  assert.ok(bodyOf(held.sent[0]).includes(HELD_LINE));

  appendHeldPull(folder.path, { url: URL, held: false, reason: "released", who: null, at: "2026-12-29T01:00:00Z" });
  assert.ok(!bodyOf(invoke(["edit", "12", "--body", BODY]).sent[0]).includes("Held until"));
});

test("HEY-561: the newest line of an address counts, a missing record is empty, and a line that is no change is said", () => {
  assert.deepEqual([readHeldPulls(folder.path).pulls.size, readHeldPulls(folder.path).problem], [0, null]);
  appendHeldPull(folder.path, { url: URL, held: true, reason: "a", who: "Owner", at: "2026-12-29T00:00:00Z" });
  appendHeldPull(folder.path, { url: URL, held: false, reason: "b", who: null, at: "2026-12-29T01:00:00Z" });
  assert.deepEqual(heldUrls(readHeldPulls(folder.path)), []);
  appendFileSync(join(folder.path, HELD_PULLS_FILE), "not json\n{\"url\":1}\n");
  assert.match(readHeldPulls(folder.path).problem ?? "", /2 of 4 lines/);
  assert.equal(readHeldPulls(folder.path).pulls.size, 1);
});

test("HEY-561: the body holds one line of the reason, in place of an older one", () => {
  const once = bodyWithHold("Text.", "first");
  assert.equal(bodyWithHold(once, "second"), "Text.\n\nHeld until the owner releases it: second\n");
});

test("HEY-561: a create with no body is not taken for an edit that only holds", () => {
  const result = invoke(["create", "--title", "t", "--hold", "the migration has run"]);
  assert.equal(result.code, EXIT_USAGE, result.said);
  assert.doesNotMatch(result.said, /PR NUMBER/);
  assert.deepEqual([result.sent, result.recorded], [[], undefined]);
});

test("HEY-561: the real host says so when GitHub does not answer for the pull request", () => {
  assert.throws(() => defaultHoldHost.view("99", "a11ign/lab"), /GitHub did not answer for 99 of a11ign\/lab/);
});
