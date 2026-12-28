// @ts-check
import type { ReviewBlock, Reviewer } from "../contracts/reviewer.types.ts";
import { expect, hasFunctions, isObject, isString, runChecks } from "./suite.ts";
import type { ConformanceResult, Run } from "./suite.types.ts";
import type { ReviewerProbe } from "./reviewer.types.ts";
import type { Subject } from "./reviewer.types.ts";


const OPERATIONS = ["start", "live", "close", "retire", "listedPulls", "settled", "verdictFileOf", "repostVerdict", "reprompt", "load", "refusal"] as const;
const SETTLED = new Set(["working", "ended", "gone"]);

const FAULTS = new Set(["acceptance", "environment"]);

const isBlock = ({ fault, command, reason, at }: ReviewBlock): boolean => FAULTS.has(fault) && isString(command) && isString(reason) && Number.isFinite(at);

/**
 * Whether a call's answer is a promise. A reviewer that answers a plain value holds the board's loop for every program it runs.
 * @param value the answer a call gave back
 */
const isPromise = (value: unknown): boolean => typeof value === "object" && value !== null && "then" in value && typeof value.then === "function";

/**
 * Loads the reviewer, and says whether it can start here.
 * A reviewer that cannot run on this host says why in `refusal()` after `load()`, and must then refuse `start` rather than start nothing: core relies on that to start no reviewer silently.
 * @param reviewer the reviewer under test, loaded here
 */
async function ready(reviewer: Reviewer): Promise<string | null> {
  await reviewer.load();
  const refusal = reviewer.refusal();
  expect(refusal === null || (isString(refusal) && refusal !== ""), "refusal() must be the reason it cannot start here, or null");
  return refusal;
}

const ALWAYS: Readonly<Record<string, Run<Subject>>> = {
  "load resolves and refusal says why it cannot start, or null": async ({ reviewer }) => {
    await ready(reviewer);
  },
  "the calls that spawn a program answer a promise": async ({ reviewer, probe }) => {
    const answers: Record<string, unknown> = {
      live: reviewer.live(probe.ref), settled: reviewer.settled(probe.ref), listedPulls: reviewer.listedPulls(), close: reviewer.close(probe.ref),
      repostVerdict: reviewer.repostVerdict(probe.ref, "/nonexistent/verdict.md"), reprompt: reviewer.reprompt(probe.ref), retire: reviewer.retire("not a pull request url"),
    };
    await Promise.allSettled(Object.values(answers));
    for (const [name, answer] of Object.entries(answers)) expect(isPromise(answer), `${name}() must answer a promise (contract 2.0)`);
  },
  "live is false before a reviewer is started": async ({ reviewer, probe }) => {
    expect(await reviewer.live(probe.ref) === false, "live() must be false for a head no reviewer was started for");
    const listed = await reviewer.listedPulls();
    expect(!listed.includes(probe.ref.pr), "listedPulls() must not list a pull request no reviewer was started for");
  },
  "settled is gone when there is no reviewer for the head": async ({ reviewer, probe }) => {
    expect(await reviewer.settled(probe.ref) === "gone", "settled() must be gone when no reviewer is there");
  },
  "start answers a label, or a refusal naming why": async ({ reviewer, probe }) => {
    const refusal = await ready(reviewer);
    const answer = await reviewer.start(probe.ref);
    expect(isObject(answer) && ("label" in answer ? isString(answer.label) : "refusal" in answer && isString(answer.refusal)), "start() must answer { label } or { refusal }");
    if (refusal === null) {expect("label" in answer, `start() must start a reviewer for ${probe.ref.pr}: ${"refusal" in answer ? answer.refusal : ""}`);}
    else {expect("refusal" in answer, "start() must refuse while refusal() says the reviewer cannot start here");}
    if ("label" in answer) await expectStarted({ reviewer, probe });
  },
  "verdictFileOf is a path or null": async ({ reviewer, probe }) => {
    const file = await reviewer.verdictFileOf(probe.ref);
    expect(file === null || isString(file), "verdictFileOf() must be the verdict file's path, or null when the reviewer wrote none");
  },
  "repostVerdict and reprompt answer, and never throw for a refusal": async ({ reviewer, probe }) => {
    const repost = await reviewer.repostVerdict(probe.ref, "/nonexistent/verdict.md");
    expect("posted" in repost || ("refusal" in repost && typeof repost.final === "boolean"), "repostVerdict() must answer { posted } or { refusal, final }");
    const prompt = await reviewer.reprompt(probe.ref);
    expect("prompted" in prompt || "refusal" in prompt, "reprompt() must answer { prompted } or { refusal }");
    await expectPlanStepReprompts({ reviewer, probe });
    const decided = await reviewer.reprompt(probe.ref, { doneWhen: null, decisions: "## Decisions\n\n- Widen the policy, by the chairman's decision." });
    expect("prompted" in decided || "refusal" in decided, "reprompt() with a brief that quotes the ticket's decisions must answer { prompted } or { refusal }");
    const answered = await reviewer.reprompt(probe.ref, { doneWhen: null, rereview: { replies: [], body: [{ kind: "removed", text: "Out of Region: none" }, { kind: "added", text: "Outside-Region: src/a.ts — the reason" }] } });
    expect("prompted" in answered || "refusal" in answered, "reprompt() with a re-review brief that carries the description's changed lines must answer { prompted } or { refusal }");
  },
  "progress and nudge, where there are any, answer and never throw for a refusal (contract 2.4)": async ({ reviewer, probe }) => {
    const progress = await reviewer.progress?.(probe.ref);
    expect(progress === undefined || progress === null || "unread" in progress || "output" in progress, "progress() must answer { output, error }, { unread } or null");
    const nudge = await reviewer.nudge?.(probe.ref);
    expect(nudge === undefined || "prompted" in nudge || "refusal" in nudge, "nudge() must answer { prompted } or { refusal }");
  },
  "seatLabelOf, where there is one, is a label or null (contract 2.7)": ({ reviewer, probe }) => {
    const label = reviewer.seatLabelOf?.(probe.ref.pr) ?? null;
    expect(label === null || (isString(label) && label !== ""), "seatLabelOf() must be the seat's label, or null");
  },
  "blockedOf, where there is one, is a block, why it is unusable, or null (contract 2.5)": ({ reviewer, probe }) => {
    const read = reviewer.blockedOf?.(probe.ref) ?? null;
    expect(read === null || ("unusable" in read ? isString(read.unusable) : isBlock(read)), "blockedOf() must answer { fault, command, reason, at }, { unusable } or null");
  },
  "close answers closed, gone or busy, or a refusal": async ({ reviewer, probe }) => {
    const answer = await reviewer.close(probe.ref);
    expect(("state" in answer && ["closed", "gone", "busy"].includes(answer.state)) || "refusal" in answer, "close() must answer { state } or { refusal }");
  },
  "retire answers retired, or a refusal, and lists the pull request no more": async ({ reviewer, probe }) => {
    const answer = await reviewer.retire(probe.ref.pr);
    expect(("retired" in answer && answer.retired === true) || "refusal" in answer, "retire() must answer { retired } or { refusal }");
    if (!("retired" in answer)) return;
    const listed = await reviewer.listedPulls();
    expect(!listed.includes(probe.ref.pr), "listedPulls() must not list a pull request whose reviewer was retired");
  },
};

/**
 * Runs every check against `reviewer`, so one run reports EVERY way a reviewer is wrong. The checks are ordered: they start a reviewer and then close and retire it. The suite starts, closes and retires a reviewer, so it runs only against an implementation with a sandbox to do it in (the fake, or an adapter given a fake herdr).
 * @param reviewer the reviewer under test
 * @param probe the pull request, at its head, that the suite starts a reviewer for
 * @throws ContractError listing each failed check
 */
export function runReviewerConformance(reviewer: Reviewer, probe: ReviewerProbe): Promise<ConformanceResult> {
  return runChecks("reviewer", { reviewer, probe }, {
    shape: ({ reviewer: candidate }) => expect(hasFunctions(candidate, OPERATIONS), `a reviewer is an object with ${OPERATIONS.join(", ")} functions`),
    always: ALWAYS,
  });
}

/** What a `reviewer` that answered a label for the `probe` then says of it. */
async function expectStarted({ reviewer, probe }: Subject): Promise<void> {
  expect(await reviewer.live(probe.ref) === true, "live() must be true once start() answered a label");
  const listed = await reviewer.listedPulls();
  expect(listed.includes(probe.ref.pr), "listedPulls() must list the pull request a reviewer was started for");
  expect(SETTLED.has(await reviewer.settled(probe.ref)), "settled() must be working, ended or gone");
}

async function expectPlanStepReprompts({ reviewer, probe }: Subject): Promise<void> {
  for (const section of ["Step 3 of 9: the section of the plan", null]) {
    const stepped = await reviewer.reprompt(probe.ref, { doneWhen: null, step: { step: 3, of: 9, section } });
    expect("prompted" in stepped || "refusal" in stepped, "reprompt() with a brief that names a plan step must answer { prompted } or { refusal }");
  }
}
