// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh
/**
 * Tests for the board and promotion steps: the Status move, the labels written after it, and the read-back that confirms them, for a filing and for --promote.
 * The acceptance parser charges this file with the import closure of `row-file.ts`, which spawns `gh`, so every dependency a test calls is injected and no test lets a real spawn happen.
 */
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { boardAndVerify } from "../../row-file/roadmap-and-milestone-checks.ts";
import { labelSetForPromotion, promoteArgvRefusal, promoteFromArgv, promoteRefusalReason, promoteRow, promotionLabelsSettled, unverifiedPromotionFields } from "../../row-file/roadmap-and-milestone-checks.ts";
import { CLAIM_LABEL } from "../../claims/claim-labels.ts";
import { REPO } from "../../project/project-identity.ts";
import { forgetActivation, substituteCodeHost } from "../../plugins/active.ts";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import { fakeRow as worldRow } from "../../plugins/fakes/code-host-rows.ts";
import { COMPLETE_BODY, SKIP_NO_PACKAGES, capturingWrites } from "./row-file-fixture.ts";

afterEach(() => forgetActivation());


type Board = { ok: true } | { ok: false; message: string };

/**
 * The fake code host for one board step. Every label edit is recorded, because whether the labels were applied is a call a fake cannot answer otherwise.
 * @param given the outcomes to fake
 * @param given.moved whether the Status move succeeds
 * @param given.addFails whether adding the item to the project fails
 */
const boardDeps = ({ moved, addFails = false }: { moved: boolean; addFails?: boolean }) => {
  const host = createFakeCodeHost();
  const world = host.rowsWorld;
  world.repo = REPO;
  world.rows.set(1248, worldRow(world, 1248, { body: "prose\n\nFiled-by: worker-capture\n" }));
  world.filing.rowMilestones.set(`${REPO}#1248`, "Road to version one");
  if (addFails) world.failures.set("addRowToProject", new Error("HTTP 502"));
  substituteCodeHost(host);
  const edits: string[][] = [];
  const addLabels = host.rows!.addLabelsToRowIn;
  host.rows!.addLabelsToRowIn = (request) => { edits.push([...request.labels]); addLabels(request); };
  const deps = {
    run: (): string => { throw new Error("the fake code host acts on its own state: no gh is run"); },
    fetchBoardStatus: () => "Backlog",
    fetchLabels: () => ({ labels: ["backlog", "lane:any"], body: "", milestone: "Road to version one" }),
    moveStatus: () => (moved ? { moved: true } : { moved: false, reason: "GraphQL 500" }),
    ensureLabels: () => {},
  };
  return { deps, edits };
};

const boardArgs = {
  issueNumber: 1248, url: "https://github.com/x/y/issues/1248",
  boarding: { status: "Backlog", label: "backlog" },
  session: "worker-capture", laneLabels: ["lane:any"], milestone: "Road to version one",
};

test("#1249: a Status failure names the labels it skipped, and how to apply both", () => {
  const outcome = boardAndVerify(boardArgs, boardDeps({ moved: false }).deps as never);
  assert.equal(outcome.ok, false);
  assert.match(outcome.message, /were NOT applied/,
    "the refusal must say the labels did not land -- following it exactly must leave the row boarded");
  assert.match(outcome.message, /`backlog`\/`lane:any`/, "and name WHICH labels, not 'the labels'");
  assert.match(outcome.message, /--add-label backlog --add-label lane:any/,
    "and be followable: the command that repairs BOTH halves, not a description of one");
});

test("#1249 POSITIVE CONTROL: when the Status succeeds the labels are actually APPLIED", () => {
  const { deps, edits } = boardDeps({ moved: true });
  const outcome = boardAndVerify(boardArgs, deps as never) as Board;
  assert.equal(outcome.ok, true,
    "the success path must actually succeed -- the old control passed on a read-back refusal too");
  assert.deepEqual(edits, [["backlog", "lane:any"]],
    "the labels the failure message says were SKIPPED are the ones this path applies, in one edit (the arguments are `filing-rows.test.ts`'s)");
});

test("#1249 NEGATIVE CONTROL: when the Status fails the labels are not applied at all", () => {
  const { deps, edits } = boardDeps({ moved: false });
  boardAndVerify(boardArgs, deps as never);
  assert.deepEqual(edits, [],
    "the early return is what the refusal is reporting -- if the labels landed anyway it is lying");
});

test("#1250: the item-add rung names BOTH steps it skips, and repairs all three", () => {
  const { deps, edits } = boardDeps({ moved: true, addFails: true });
  const outcome = boardAndVerify(boardArgs, deps as never) as Board;
  assert.equal(outcome.ok, false);
  const message = (outcome as { message: string }).message;
  assert.match(message, /neither the Status "Backlog" nor/, "it must name the Status as skipped");
  assert.match(message, /`backlog`\/`lane:any`/, "and WHICH labels, not 'the labels'");
  assert.match(message, /item-edit 1 --owner \S+ --url \S+ --field Status --value "Backlog"/,
    "and be followable for the Status, not only describe it");
  assert.match(message, /--add-label backlog --add-label lane:any/, "and for the labels");
  assert.deepEqual(edits, [], "neither later step ran, which is what the message reports");
});

/**
 * A fake row whose labels are written by the fake, so the read-back reads the write rather than a second fixture. The fake writes labels with the real endpoint's set semantics, unless `additiveLabelWrite` asks for appending.
 * @param options the row's starting state and what the fake injects
 * @param options.labels the labels the row starts with
 * @param options.state whether the row starts OPEN or CLOSED
 * @param options.body the row's body
 * @param options.status the row's Project Status
 * @param options.failLabelWrite whether a label write throws
 * @param options.additiveLabelWrite whether a label write appends instead of setting the list
 * @param options.claimedDuringStatusMove labels a concurrent claim adds during the Status move, the window a claim can land in
 * @param options.onLabelWrite a hook run before each label write
 */
function fakeRow(options: {
  labels?: string[];
  state?: "OPEN" | "CLOSED";
  body?: string;
  status?: string;
  failLabelWrite?: boolean;
  additiveLabelWrite?: boolean;
  claimedDuringStatusMove?: string[];
  onLabelWrite?: () => void;
} = {}) {
  const state = options.state ?? "OPEN";
  const host = createFakeCodeHost();
  const world = host.rowsWorld;
  world.repo = REPO;
  const held = worldRow(world, 2111, { labels: [...(options.labels ?? ["backlog", "lane:any"])], body: options.body ?? COMPLETE_BODY, state });
  world.rows.set(2111, held);
  world.rows.set(2050, held);
  substituteCodeHost(host);
  const row = { get labels() { return held.labels; }, set labels(labels: string[]) { held.labels = labels; }, status: options.status ?? "Backlog" };
  const writes: { repo: string; number: number; labels: string[] }[] = [];
  const setLabels = host.rows!.setRowLabels;
  host.rows!.setRowLabels = (request) => {
    options.onLabelWrite?.();
    writes.push({ repo: request.repo, number: request.number, labels: [...request.labels] });
    if (options.failLabelWrite) throw new Error("HTTP 502: Bad gateway (github.com)");
    if (options.additiveLabelWrite) held.labels = [...held.labels, ...request.labels.filter((label) => !held.labels.includes(label))];
    else setLabels(request);
  };
  const deps = {
    run: (): string => { throw new Error("the fake code host acts on its own state: no gh is run"); },
    fetchLabels: () => ({ number: 2111, title: "a real row", state, labels: [...row.labels] }),
    fetchBoardStatus: () => row.status,
    moveStatus: (_n: number, status: string) => {
      row.status = status;
      if (options.claimedDuringStatusMove) row.labels = [...row.labels, ...options.claimedDuringStatusMove];
      return { moved: true as const };
    },
    ensureLabels: () => {},
  };
  const labelWrites = () => writes;
  return { row, deps, labelWrites };
}

test("#2111 ACCEPTANCE, MUTATION TARGET: the Status moves first, and the labels are then written by "
  + "EXACTLY ONE request that SETS the whole list -- no `--add-label`/`--remove-label` pair anywhere, "
  + "because one `gh issue edit` invocation carrying both is one COMMAND and not one write (#677)", { skip: SKIP_NO_PACKAGES }, () => {
  const order: string[] = [];
  const { row, deps, labelWrites } = fakeRow({ onLabelWrite: () => order.push("labels") });
  const code = promoteRow(["--promote=2111", "--session=worker-capture"], {
    ...deps,
    moveStatus: (_n: number, status: string) => { order.push(`status:${status}`); row.status = status;
      return { moved: true as const }; },
  });
  assert.equal(code, 0);
  assert.deepEqual(order, ["status:Ready", "labels"],
    `the Status moves before a single label write -- got: ${JSON.stringify(order)}`);
  assert.equal(labelWrites().length, 1, "one request, and the reason it is one is what makes it atomic");
  assert.deepEqual(labelWrites()[0], { repo: REPO, number: 2111, labels: ["ready", "lane:any"] },
    "the whole list in one request, every other label carried (the request is GitHub's `Set labels for an issue`, one PUT with no `--add-label`/`--remove-label` pair: `filing-rows.test.ts`)");
  assert.deepEqual(row.labels, ["ready", "lane:any"], "and the row ends carrying exactly that list");
});

test("#2111 ACCEPTANCE, MUTATION TARGET, FAILURE INJECTION: when the label write FAILS the row's labels "
  + "are UNTOUCHED -- neither the both-labels state this row is about nor the neither-label one -- and "
  + "the act says so at exit 2 rather than reporting a promotion", { skip: SKIP_NO_PACKAGES }, () => {
  const { row, deps, labelWrites } = fakeRow({ failLabelWrite: true });
  const { result: code, text: stderr } = capturingWrites("stderr", () => promoteRow(["--promote=2111"], deps));
  assert.equal(code, 2, "written (the Status) and unconfirmed -- createIssue's own code for exactly that");
  assert.deepEqual(row.labels, ["backlog", "lane:any"],
    "the labels are as they were: a failed set replacement applies no half of anything");
  assert.equal(labelWrites().length, 1, "and nothing retried or attempted a rollback write on top of it");
  assert.equal(row.status, "Ready", "the Status did move, which is the inconsistency the message must name");
  assert.match(stderr, /UNTOUCHED/);
  assert.match(stderr, /NOT in the both-labels state/);
  assert.match(stderr, /--promote=2111 --session=<you>` again\. It is idempotent/,
    "the recovery is this act, not a hand-written rollback that would be a second non-atomic write");
});

test("#2111 ACCEPTANCE, FAILURE INJECTION: the RECOVERY -- a second run after a failed label write "
  + "promotes the row and leaves exactly the intended list, so Status-first has a real repair behind it "
  + "rather than an ordering argument", { skip: SKIP_NO_PACKAGES }, () => {
  const failing = fakeRow({ failLabelWrite: true });
  assert.equal(promoteRow(["--promote=2111"], failing.deps), 2);
  const { row, deps, labelWrites } = fakeRow({ labels: failing.row.labels, status: failing.row.status });
  assert.equal(promoteRow(["--promote=2111", "--session=worker-capture"], deps), 0);
  assert.deepEqual(row.labels, ["ready", "lane:any"]);
  assert.equal(labelWrites().length, 1);
});

test("#2111 ACCEPTANCE, FAILURE INJECTION: if the endpoint APPENDED instead of replacing, the read-back "
  + "refuses to report a promotion -- the replacement semantics are checked rather than trusted", { skip: SKIP_NO_PACKAGES }, () => {
  const { row, deps } = fakeRow({ additiveLabelWrite: true });
  const code = promoteRow(["--promote=2111"], deps);
  assert.equal(code, 2, "`backlog` survived the write, and the middle clause of the read-back asks exactly that");
  assert.deepEqual(row.labels, ["backlog", "lane:any", "ready"],
    "the fake is the one behaving additively; the assertion is that the act notices");
});

test("#2111 ACCEPTANCE, MUTATION TARGET: a claim landing between the gate and the write is REFUSED, "
  + "never written over -- a set write computed from the older read would erase the claim's own labels "
  + "to add `ready`", { skip: SKIP_NO_PACKAGES }, () => {
  const { row, deps, labelWrites } = fakeRow({
    claimedDuringStatusMove: [CLAIM_LABEL, "session:worker-judge", "branch:agent/x"],
  });
  const code = promoteRow(["--promote=2111"], deps);
  assert.equal(code, 2);
  assert.equal(labelWrites().length, 0, "no label write at all");
  assert.deepEqual(row.labels, ["backlog", "lane:any", CLAIM_LABEL, "session:worker-judge", "branch:agent/x"],
    "the claim's labels are intact -- destroying a claim to add a label is worse than not promoting");
});

test("#2111 ACCEPTANCE: labelSetForPromotion is the whole list -- `ready` in, `backlog` out, every other "
  + "label kept, and it says `ready` once however the row spelled it", () => {
  assert.deepEqual(labelSetForPromotion(["backlog", "lane:any"]), ["ready", "lane:any"]);
  assert.deepEqual(labelSetForPromotion(["backlog", "ready", "lane:any"]), ["ready", "lane:any"]);
  assert.deepEqual(labelSetForPromotion(["Ready", "lane:ceo", "out-of-release"]),
    ["ready", "lane:ceo", "out-of-release"], "case-insensitively, the way `sameLabel` reads every label here");
  assert.deepEqual(labelSetForPromotion([]), ["ready"]);
});

test("#2111 ACCEPTANCE: promotionLabelsSettled is what stops an already-Ready row being written at all -- "
  + "a set write that changes nothing is still a write, and a write can still clobber", { skip: SKIP_NO_PACKAGES }, () => {
  assert.equal(promotionLabelsSettled(["ready", "lane:any"]), true);
  assert.equal(promotionLabelsSettled(["backlog", "ready"]), false, "the half-promoted state is not settled");
  assert.equal(promotionLabelsSettled(["backlog"]), false);
  const { row, deps, labelWrites } = fakeRow({ labels: ["ready", "lane:any"] });
  assert.equal(promoteRow(["--promote=2111"], deps), 0);
  assert.equal(labelWrites().length, 0, "no label request for a row whose labels already say it");
  assert.deepEqual(row.labels, ["ready", "lane:any"]);
  assert.equal(row.status, "Ready", "and the Status is still moved and still verified");
});

test("#2111 ACCEPTANCE: a row already carrying BOTH labels is repaired by the one write, and reported "
  + "promoted once the read-back confirms it", { skip: SKIP_NO_PACKAGES }, () => {
  const { row, deps, labelWrites } = fakeRow({ labels: ["backlog", "ready", "lane:any"] });
  assert.equal(promoteRow(["--promote=2050"], deps), 0);
  assert.deepEqual(labelWrites()[0], { repo: REPO, number: 2050, labels: ["ready", "lane:any"] });
  assert.deepEqual(row.labels, ["ready", "lane:any"]);
});

test("#2111 ACCEPTANCE, MUTATION TARGET: a well-formed row is NOT refused -- the control for the "
  + "claimability refusal, which would otherwise pass by refusing every promotion", { skip: SKIP_NO_PACKAGES }, () => {
  const { row, deps } = fakeRow();
  assert.equal(promoteRow(["--promote=2111", "--session=worker-capture"], deps), 0,
    "COMPLETE_BODY carries Region, Acceptance and Open-check, so nothing may refuse it");
  assert.equal(row.status, "Ready", "and the Status move actually ran rather than being skipped");
});

test("#2111 ACCEPTANCE, MUTATION TARGET: a row whose body is missing a required section is REFUSED, and "
  + "NOTHING is written -- not the Status, not a label", () => {
  const incomplete = "## Region\n\npackages/lab/src/packaging/foo.ts\n\n## Acceptance\n\n```\nnpx tsx --test x\n```\n";
  const { row, deps, labelWrites } = fakeRow({ body: incomplete });
  assert.equal(promoteRow(["--promote=2050"], deps), 1, "refused before anything was written");
  assert.equal(labelWrites().length, 0);
  assert.equal(row.status, "Backlog", "no Status move -- a refusal leaves the row exactly as it was");
});

test("#2111: the claimability refusal is the SAME rule the claim side enforces, named through "
  + "templateFieldsReason and fileRefusalReason rather than re-derived here", { skip: SKIP_NO_PACKAGES }, () => {
  const missingOpenCheck = "## Region\n\nx.ts\n\n## Acceptance\n\n```\nnpx tsx --test x\n```\n";
  const reason = promoteRefusalReason(missingOpenCheck, 2050);
  assert.match(String(reason), /#2050 is missing Open-check/);
  assert.equal(promoteRefusalReason(COMPLETE_BODY, 2111), null, "and a complete body is not refused");
  const duplicated = `${COMPLETE_BODY}\n## Acceptance: none -- nothing to run\n`;
  assert.match(String(promoteRefusalReason(duplicated, 2050)), /DUPLICATE/);
});

test("#2111 ACCEPTANCE: the read-back refuses to report success when `backlog` is still on the row -- "
  + "the one clause that asks whether something LEFT", { skip: SKIP_NO_PACKAGES }, () => {
  const code = promoteRow(["--promote=2111"], {
    ...fakeRow().deps,
    fetchLabels: () => ({ number: 2111, title: "a real row", state: "OPEN" as const,
      labels: ["backlog", "ready", "lane:any"] }),
  });
  assert.equal(code, 2, "written but unconfirmed -- createIssue's own code for exactly that");
});

test("#2111: unverifiedPromotionFields names each of the three facts separately", () => {
  assert.deepEqual(unverifiedPromotionFields({ labels: ["ready"], boardStatus: "Ready" }), []);
  assert.deepEqual(unverifiedPromotionFields({ labels: ["backlog"], boardStatus: "Ready" }).length, 2,
    "`ready` absent AND `backlog` still present are two separate facts, and a reader repairing the row "
    + "needs both named");
  assert.match(unverifiedPromotionFields({ labels: ["ready"], boardStatus: "Backlog" })[0],
    /reads "Backlog", not "Ready"/);
  assert.match(unverifiedPromotionFields({ labels: ["ready"], boardStatus: null })[0], /membership/);
});

test("#2111: a Status move that fails writes NO label at all, and says so -- the order in which the "
  + "first failure is a no-op", () => {
  const { row, deps, labelWrites } = fakeRow();
  const code = promoteRow(["--promote=2111"], {
    ...deps,
    moveStatus: () => ({ moved: false as const, reason: "is not an item in project 1", notOnBoard: true }),
  });
  assert.equal(code, 1, "nothing was written, so this is a refusal rather than a half-promotion");
  assert.equal(labelWrites().length, 0);
  assert.deepEqual(row.labels, ["backlog", "lane:any"]);
});

test("#2111: a CLOSED row and an already-CLAIMED row are refused, each for its own reason", () => {
  assert.equal(promoteRow(["--promote=2111"], fakeRow({ state: "CLOSED" }).deps), 1);
  const claimed = fakeRow({ labels: [CLAIM_LABEL, "session:worker-capture", "started"] });
  assert.equal(promoteRow(["--promote=2111"], claimed.deps), 1);
  assert.equal(claimed.labelWrites().length, 0);
  assert.equal(claimed.row.status, "Backlog", "refused at the gate, so not even the Status moved");
});

test("#2111: --promote= refuses every other filing argument rather than ignoring it, and accepts only "
  + "--session=", () => {
  assert.equal(promoteArgvRefusal(["--promote=2111"]), null);
  assert.equal(promoteArgvRefusal(["--promote=2111", "--session=worker-capture"]), null);
  assert.match(String(promoteArgvRefusal(["--promote=2111", "--title", "x"])), /--title/);
  assert.match(String(promoteArgvRefusal(["--promote=2111", "--ready"])), /--ready/);
});

test("#2111: promoteFromArgv reads a row number and nothing else", () => {
  assert.equal(promoteFromArgv(["--promote=2111"]), 2111);
  assert.equal(promoteFromArgv(["--promote=0"]), null);
  assert.equal(promoteFromArgv(["--promote=x"]), null);
  assert.equal(promoteFromArgv(["--promote="]), null);
  assert.equal(promoteFromArgv(["--session=x"]), null);
  assert.equal(promoteRow(["--promote=nope"], fakeRow().deps), 1);
});
