// @ts-check
/** The look a start records: what its reviewer was briefed with, so a later change can be told. */
import { withoutKeys } from "../../../lib/values/without-keys.ts";
import { isSummonedByPerson } from "../../decisions/answered-question.ts";
import type { PoolContext } from "../../pool/pool-context.types.ts";
import { heldBy } from "../../pool/standoff/pool-standoff/rereview-record.ts";
import type { Look } from "../../reviewer-port/reviewer-memory-file.types.ts";
import type { StartKind } from "../reviewer-start-attempts.types.ts";
import type { RecordedStart,RecordStartRequest } from "./start-look.types.ts";

/**
 * The look a start of `head` of `url` records in the pool `context` before it starts the reviewer, and what an earlier start left: whether the head was recorded before this one,
 * the look that recorded it, and the look this start writes -- the brief's decisions when a run holds the pull request, the lines of the ticket's Decisions
 * that summoned a re-review (A11-290), and the stand-in a `kind` stands in for (HEY-145). `briefed` is what the reviewer started here reads (HEY-325): an `adopted` one was not started here, so what it read is not known. The decisions a start was briefed with are known only when a run holds the pull request: with none, the brief carries no ticket, and a later change cannot be told from the first sight of them.
 */
export function recordedStartOf(context: PoolContext, { url, head, kind, adopted }: RecordStartRequest): RecordedStart {
  const key = `${url}@${head}`;
  const { looks } = context.reviewerMemory;
  const recordedBefore = kind.recorded.has(key);
  const earlierLook = looks.get(key);
  kind.recorded.add(key);
  const decisions = heldBy(context, url) === undefined ? {} : { decisions: kind.brief.decisions ?? "", plan: kind.brief.planDecisions ?? "" };
  const stoodIn = kind.standsIn === true ? earlierLook : undefined;
  const look = stoodIn === undefined ? freshLook(context.now(), kind, decisions) : standInLook(stoodIn, context.now());
  looks.set(key, briefedLook(withAnsweredAsk(look, earlierLook), adopted ? undefined : decisions.decisions));
  return { recordedBefore, earlierLook };
}

/** The look of a start of `kind` at `at` that stands in for none, with the `decisions` known of its brief. It keeps the lines of the ticket's Decisions that summoned a re-review, so that one that stays not convinced after them can be shown to the planner (A11-290). PURE. */
function freshLook(at: number, kind: StartKind, decisions: Pick<Look, "decisions" | "plan">): Look {
  const { rereview } = kind.brief;
  const decided = (rereview?.decisions ?? []).filter(({ kind: change }) => change === "added").map(({ text }) => text).join("\n");
  return { at, body: kind.body, ...decisions, ...(decided !== "" && { decided }), ...(rereview !== undefined && { rereview }) };
}

/** `look`, keeping the ask `earlier` held, or had kept, when a person's answer summons this start, so a start that ends with no verdict leaves the question standing (HEY-466). PURE. */
function withAnsweredAsk(look: Look, earlier: Look | undefined): Look {
  const ask = earlier?.asked === undefined ? earlier?.answeredAsk : { text: earlier.asked, at: earlier.askedAt ?? earlier.at };
  return ask === undefined || !isSummonedByPerson(look) ? look : { ...look, answeredAsk: ask };
}

/** `look` with the Decisions its reviewer was started with, `briefed`, where this start knows them (HEY-325). PURE. */
const briefedLook = (look: Look, briefed: string | undefined): Look => (briefed === undefined ? look : { ...look, briefed });

/** The look of a re-review started at `startedAt` that stands in for the one `look` is of: that one's, so what its brief did not tell is still new (HEY-145), less the question the door would not post. PURE. */
const standInLook = (look: Look, startedAt: number): Look => ({ ...withoutKeys(look, "asked", "askedAt", "answeredAt", "refusedOver", "briefed"), startedAt });
