// @ts-check
import { conditionHolds, declaredWaitsOf, hoursSince, waitItemOf, MANUAL_WAIT_HOURS } from "./wait-condition.ts";
import { CLAIM_LABEL } from "./claims/claim-labels.ts";
import { SESSION_PREFIX } from "./project-vocabulary.ts";
import { IDLE_STATUSES } from "./claims/idle-claimant.ts";
import { listingIsComplete } from "./herdr-agents.ts";
import { subjectMention, subjectRef } from "./review/review-attribution.ts";
import { MANAGER_SEATS, decidedBy } from "./decided-by.ts";
import { BOARD_HOLDER, HOLD_PREFIX, holdersOf } from "./hold-label.ts";

export type Wait = import("./wait-condition.ts").Wait;
export type WaitFacts = import("./wait-condition.ts").WaitFacts;
export type RefFact = import("./wait-condition.ts").RefFact;

export { HOLD_PREFIX, holdersOf } from "./hold-label.ts";

/**
 * IS THIS HELD PR STILL EXCUSED? The hold label alone does not say so: a hold is excused while a condition it names is
 * UNRESOLVED OR UNKNOWN, while a `manual` hold is younger than `MANUAL_WAIT_HOURS`, and while a hold with NO reason has been quiet
 * for less than that.
 *
 * A condition that cannot be read is excused, not released: a refused read must not end a freeze. The age of a hold with no
 * date is likewise unknown and excused.
 * @param pr the pull request as the listing read it, with its labels, body, comments and last change
 * @param pr.body the pull request's body, where a hold's condition is written
 * @param pr.comments the pull request's comments, as the listing gives them
 * @param pr.labels the pull request's labels
 * @param pr.updatedAt when the pull request last changed
 * @param given what the reading checks the hold against
 * @param given.facts the wait facts the conditions are read from
 * @param given.now the current time, in milliseconds
 */
export function holdExcused(pr: { body?: string; comments?: any[]; labels?: any[]; updatedAt?: string; }, { facts, now }: { facts: WaitFacts; now: number; }): boolean {
  if (holdersOf((pr.labels ?? []).map((label) => String(label?.name ?? label))).length === 0) return false;
  const hold = holdReasonOf(pr);
  if (hold.reason === "until") return !hold.waits.some((w) => conditionHolds(w, facts) === true);
  const quietSince = hold.reason === "manual" ? hold.since : waitItemOf(pr, "pr").updatedAt;
  return quietSince === null || hoursSince(quietSince, now) < MANUAL_WAIT_HOURS;
}

/**
 * WHY IS THIS PR HELD, AS THE HOLD SAID AT THE TIME? `{ reason: "until", waits }` when it names a condition (`pr:hold --until
 * "closed #N"`, or a `Waiting-for:` line in the body), `"manual"` when it said so out loud, `"none"` when it said nothing.
 * `since` is when the marker comment was posted, the only date a hold carries.
 * WHETHER a PR is held is the label's; WHY it is held is this.
 * @param pr the pull request as the listing read it, with its body, comments and labels
 * @param pr.body the pull request's body, where a hold's condition is written
 * @param pr.comments the pull request's comments, as the listing gives them
 * @param pr.labels the pull request's labels
 */
export function holdReasonOf(pr: { body?: string; comments?: any[]; labels?: any[]; }): { reason: "until" | "manual" | "none"; waits: Wait[]; since: number | null; } {
  const { waits, markedAt } = declaredWaitsOf(waitItemOf(pr, "pr"));
  if (waits.some((w) => w.state === "manual")) return { reason: "manual", waits, since: markedAt };
  if (waits.some((w) => w.state !== "unreadable")) return { reason: "until", waits, since: markedAt };
  return { reason: "none", waits, since: markedAt };
}

/** The class a hold on a row nobody is working is recorded under. */
export const IDLE_HOLD_CLASS = "hold-on-idle-row";

/** How long a held PR's target may sit with no claim before the hold is an incident. */
export const IDLE_HOLD_MINUTES = 15;

const MS_PER_MINUTE = 60_000;

/** A pull request that closes the target: `repo` is `owner/repo`. */
export type PullRequestRef = { number: number, repo: string };

/**
 * WHAT A `closed #N` HOLD WAITS FOR, as the caller read it: the condition (its `repo` already resolved, a bare `#n` naming the held PR's own repository) and the
 * target's state, labels and last change. `fact` is `wait-condition.ts`'s own `RefFact`, so the gate's reading and the take-time reading are one shape.
 */
export type HoldTarget = { wait: Wait, fact: RefFact };

/** A hold already in force on a target nobody is working. `key` is stable for one hold, so a detector that sees it twice files it once. */
export type IdleHoldIncident = { class: typeof IDLE_HOLD_CLASS, key: string, pr: PullRequestRef, target: string, minutes: number, reason: string };

/**
 * IS THIS HOLD, ALREADY IN FORCE, AN INCIDENT? A held PR whose target has had no claim for more than
 * `IDLE_HOLD_MINUTES` (strictly: at the bound it is not one). `null` below the bound, for a PR that is not held, for a target the rule does not apply to, and
 * when the hold has no date, because an age nobody can read is an unknown and never "long enough" (the same rule `holdExcused` keeps).
 *
 * THE CLOCK STARTS AT THE LATER OF THE HOLD AND THE TARGET'S LAST CHANGE, so a claim that was just released, or a row somebody just commented on, restarts it.
 * That can only make an incident late, never wrong: GitHub carries no "unclaimed since", and a detector that calls an incident early files noise nobody reads.
 *
 * The call site is the gate's hold-lift, which also lifts the label; this reads the facts passed in and calls nothing.
 * @param hold the held pull request: its number, repository and labels, and `since`, the date its hold marker was posted (`null` when undated)
 * @param hold.pr the pull request that is held
 * @param hold.labels its labels
 * @param hold.since when the hold was taken, `null` when undated
 * @param target the row the hold waits for, with its state, labels and last change
 * @param given what the caller read, and the current time
 * @param given.now the current time, in milliseconds
 * @param given.openPullRequests the open pull requests that close the target
 */
export function idleHoldIncident(hold: { pr: PullRequestRef; labels: string[]; since: number | null; }, target: HoldTarget,
  { now, openPullRequests }: { now: number; openPullRequests: PullRequestRef[]; }): IdleHoldIncident | null {
  if (holdersOf(hold.labels).length === 0 || hold.since === null) return null;
  const reason = holdTargetIdleReason(target, { openPullRequests });
  if (reason === null) return null;
  const targetKey = "key" in target.wait ? target.wait.key : target.wait.text;
  const idleSince = Math.max(hold.since, target.fact.changedAt ?? hold.since);
  const minutes = (now - idleSince) / MS_PER_MINUTE;
  if (minutes <= IDLE_HOLD_MINUTES) return null;
  return {
    class: IDLE_HOLD_CLASS,
    key: `${IDLE_HOLD_CLASS}:${hold.pr.repo}#${hold.pr.number}:${targetKey}:${hold.since}`,
    pr: hold.pr, target: targetKey, minutes: Math.floor(minutes), reason,
  };
}

/**
 * IS THE ROW THIS HOLD WAITS FOR ONE NOBODY IS WORKING? A REASON when it is, `null` when it is not or when the question does not apply.
 *
 * **A hold that waits for a row nobody is working never ends.**
 *
 * The question applies only to a `closed` wait on an OPEN row. A `merged`, `labelled` or `unlabelled` condition, `manual`, or a target already closed is not
 * "waiting for a claimant", and a refusal there would be a rule about something else. CLAIMED is the claim vocabulary's own: `in-progress`, or any `session:` label
 * (a claim recorded before its owner is named has the first and not the second, and is still a claim). `openPullRequests` are the pull requests that close the
 * target: a row with one is in flight whoever claimed it.
 * @param target the row the hold waits for, with its wait, its state and its labels
 * @param given what the caller read; this calls nothing
 * @param given.openPullRequests the pull requests that close the target: a row with one is in flight whoever claimed it
 */
export function holdTargetIdleReason(target: HoldTarget, { openPullRequests }: { openPullRequests: PullRequestRef[]; }): string | null {
  const { wait, fact } = target;
  if (wait.state !== "closed" || fact.state !== "open") return null;
  if (fact.labels.some((label) => label === CLAIM_LABEL || label.startsWith(SESSION_PREFIX))) return null;
  if (openPullRequests.length > 0) return null;
  return `${wait.key} is OPEN, nobody holds it (no \`${CLAIM_LABEL}\` and no \`${SESSION_PREFIX}*\` label) and no open pull request closes it, so the condition cannot come true `
    + "while it stays so: the held pull request would sit green until somebody happens to claim the row";
}

/** The cause of both orders below: the wake to the holder and the decision asked of the escalation seat. Declared in `cause-declaration.ts`. */
export const HOLD_HOLDER_CAUSE = "hold-holder-idle";

/**
 * How long a holder may sit idle, or be gone, with no declared state before it is woken, and how long after the wake before the seat that decides is asked. The
 * idle clock is the gate's own (`herdr` reports a status and never since
 * when), so the first tick that reads the holder idle starts it.
 */
export const HOLDER_IDLE_MINUTES = 30;
export const HOLDER_ESCALATE_MINUTES = 30;

/** Who decides when the holder does not answer. The holder's own seat cannot decide its own hold, so `orchestrator` holding a hold asks `ceo`. */
export const HOLD_ESCALATION_SEAT = "orchestrator";
const HOLD_ESCALATION_FALLBACK_SEAT = "ceo";

/** Who is asked to decide about a hold of `holder`'s: never the holder itself. */
export const escalationSeatFor = (holder: string): string => (holder === HOLD_ESCALATION_SEAT ? HOLD_ESCALATION_FALLBACK_SEAT : HOLD_ESCALATION_SEAT);

/** What one hold remembers between ticks, keyed by {@link holdHolderKey}: when its holder was first read idle, when it was woken, when the decision was asked. */
export type HolderMemory = { idleSince: number; wokenAt?: number; escalatedAt?: number };

/** `worker-state.ts`'s declaration, narrowed to what a hold reads (a leaf cannot import it: it reads the file system). */
export type HolderDeclaration = { state: string; at: number; pr?: { number: number; repoKey?: string } };

/** A held pull request as the reading needs it: `since` is the hold marker's date (`holdReasonOf`'s), `approved` is GitHub's own `reviewDecision`. */
export type HeldPr = { number: number; repoKey?: string; since: number | null; approved: boolean };

export type HolderStep = { step: "none" | "wake" | "escalate"; gone: boolean; idleMinutes: number; memory: HolderMemory | null };

const MS_PER_HOLDER_MINUTE = 60_000;

/** One order of the gate: the shape `wake` reads. `fallback*` is `routeWithFallback`'s, for a recipient that no workspace carries. */
export type HolderOrder = { session: string; cause: string; subject: string; discriminator: string; prompt: string; causeKey: string;
  fallback?: string; fallbackOnlyIfAbsent?: boolean; fallbackPrompt?: string };

/**
 * The managers App's logins and the leads' account: `ROLE_LOGIN.ceo` in `lane-ownership.ts`. Copied, not imported: that module loads the project's declaration
 * when it is imported, and this module is loaded by every project's wake, so the import broke a project whose declaration names no roles. Keep the two in step by hand.
 */
export const MANAGER_LOGINS: readonly string[] = Object.freeze(["a11ign-ai-leads", "a11ign-managers[bot]", "a11ign-managers", "app/a11ign-managers"]);

/** How many manager directions a hold-reminder order quotes: the newest, and no more. The rest are named, so the holder knows there is more to read. */
export const DIRECTIONS_QUOTED = 3;

/** How much of one direction is quoted. A longer one is cut and the order says so: the pull request has the rest. */
export const DIRECTION_CHARS = 1200;

/** A manager's comment on a held pull request, posted after its hold was taken. */
export type ManagerDirection = { seat: string; author: string; body: string; at: number };

/** What is said about the hold itself: who, since when and why, in the words the hold recorded, and the manager directions posted on it since. */
export type HoldFacts = { pr: HeldPr; holder: string; reason: string; directions: ManagerDirection[] };

const releaseCommand = ({ pr, holder }: { pr: HeldPr; holder: string }): string =>
  `atomaut pr:release ${pr.repoKey === undefined || pr.repoKey === "" ? "" : `--repo-key=${pr.repoKey} `}${pr.number} --session=${holder}`;

type OpenPr = { number: number; repoKey?: string; labels?: unknown[]; body?: string; comments?: unknown[]; reviewDecision?: string | null };

/**
 * EVERY HOLD'S STEP FOR ONE TICK, AS ORDERS AND AS THE MEMORY THE NEXT TICK STARTS FROM. `prs` is every open pull request the tick read (a refused list is the
 * CALLER's silence and never reaches here); `memory` is keyed by {@link holdHolderKey} and comes back holding only the holds that exist now, so a released hold forgets itself.
 * Two holders of one pull request are two holds. A hold whose holder is idle and declared nothing is woken at {@link HOLDER_IDLE_MINUTES}; the decision is asked
 * {@link HOLDER_ESCALATE_MINUTES} later; and a gone holder's wake IS the decision, so it asks once (`holderStep`).
 * @param given what the tick read
 * @param given.prs every open pull request the tick read
 * @param given.agents the agents the listing read, `null` when the listing was refused
 * @param given.declarations each holder's latest declaration, by holder
 * @param given.memory the memory of each hold, keyed by {@link holdHolderKey}
 * @param given.now the current time, in milliseconds
 */
export function holderOrdersOf({ prs, agents, declarations, memory, now }: { prs: OpenPr[]; agents: { label: string; status: string }[] | null;
  declarations: Map<string, HolderDeclaration>; memory: Record<string, HolderMemory>; now: number }): { orders: HolderOrder[]; memory: Record<string, HolderMemory> } {
  const orders: HolderOrder[] = [];
  const next: Record<string, HolderMemory> = {};
  for (const open of prs) {
    const labels = (open.labels ?? []).map((label) => String((label as { name?: unknown } | null)?.name ?? label));
    const holders = holdersOf(labels).map((label) => label.slice(HOLD_PREFIX.length)).filter((holder) => holder !== BOARD_HOLDER);
    if (holders.length === 0) continue;
    const marker = holdReasonOf(open);
    const pr: HeldPr = { number: Number(open.number), repoKey: open.repoKey, since: marker.since, approved: open.reviewDecision === "APPROVED" };
    holders.forEach((holder) => {
      const key = holdHolderKey({ pr, holder });
      const step = holderStep({ holder, pr, agents, declaration: declarations.get(holder) }, { memory: memory[key], now });
      if (step.memory !== null) next[key] = step.memory;
      const hold = { pr, holder, reason: holdReasonText(marker), directions: managerDirectionsAfter(open.comments ?? [], marker.since) };
      if (step.step === "wake") orders.push(holderWakeOrder(hold, step));
      if (step.step === "escalate") orders.push(holderDecisionOrder(hold, step));
    });
  }
  return { orders, memory: next };
}

/**
 * The hold's own reason, in the words it recorded: the condition it waits for, `manual`, or nothing said.
 * @param hold the hold as `holdReasonOf` read it
 */
function holdReasonText(hold: ReturnType<typeof holdReasonOf>): string {
  if (hold.reason === "until") return `it waits for ${hold.waits.map((wait) => wait.text).join(" and ")}`;
  return hold.reason === "manual" ? "it was taken `--until=manual`, a wait nobody can read" : "it recorded no reason";
}

/**
 * THE DECISION ORDER, to {@link HOLD_ESCALATION_SEAT}, or to `ceo` when that seat is the holder. Once per hold: the key is the hold's own.
 * @param hold the held pull request, its holder, its reason and the directions posted on it
 * @param given what the order says about how long the holder has been idle
 * @param given.idleMinutes the minutes the holder has been idle
 */
export function holderDecisionOrder(hold: HoldFacts, { idleMinutes }: { idleMinutes: number }): HolderOrder {
  const { pr, holder } = hold;
  const ref = subjectRef(pr.repoKey, pr.number);
  const seat = escalationSeatFor(holder);
  const stage = `decide-${pr.since ?? "undated"}`;
  return { session: seat, cause: "hold-holder-idle", subject: `pr-${ref}`, discriminator: stage, prompt: decisionPrompt(hold, { idleMinutes, gone: false }),
    causeKey: `${seat}/${HOLD_HOLDER_CAUSE}/pr-${ref}/${stage}` };
}

/**
 * THE DECISION ASKED OF THE ESCALATION SEAT: the pull request, the hold, what was done so far and the two ways out.
 * @param hold the held pull request, its holder, its reason and the directions posted on it
 * @param given what the order says about the holder
 * @param given.idleMinutes the minutes the holder has been idle
 * @param given.gone whether the holder no longer exists
 */
function decisionPrompt(hold: HoldFacts, { idleMinutes, gone }: { idleMinutes: number; gone: boolean }): string {
  const { pr, holder } = hold;
  const mention = subjectMention(pr);
  const state = gone
    ? `\`${holder}\` NO LONGER EXISTS (no workspace carries that label), so it could not be woken`
    : `\`${holder}\` was woken ${HOLDER_ESCALATE_MINUTES} minutes ago and is still idle (${idleMinutes} minutes idle in all) with no declared state`;
  return `${mention} IS HELD BY A SESSION THAT HAS STOPPED${pr.approved ? ", AND IT IS APPROVED" : ""}: ${state}. The hold: ${hold.reason}.\n`
    + directionsText(hold.directions)
    + `DECIDE, AND WRITE THE REASON ON THE PULL REQUEST: release it (\`${releaseCommand(hold)}\`, which only the reason on the pull request makes safe to do for another session), or take the work over `
    + "and say who now holds it. If the reason is still true, record where it ends as a field (`Waiting-for:`, `Not-before:`, `answer:<session>`).\n"
    + "THE GATE DID NOT AND WILL NOT REMOVE THE LABEL: the decision is yours, and this order is asked once for this hold.";
}

/**
 * THE DIRECTIONS AS THE ORDER QUOTES THEM: the newest {@link DIRECTIONS_QUOTED}, oldest first, each verbatim up to {@link DIRECTION_CHARS} and named by its seat and author.
 * The rest are counted, not quoted. `""` for none, so a hold with no direction after it reads exactly as it did.
 * @param directions the manager directions posted on the hold, oldest first
 */
function directionsText(directions: ManagerDirection[]): string {
  if (directions.length === 0) return "";
  const quoted = directions.slice(-DIRECTIONS_QUOTED).map(({ seat, author, body }) => {
    const shown = body.slice(0, DIRECTION_CHARS).trimEnd();
    const cut = body.length > DIRECTION_CHARS ? `\n> [cut: ${body.length - DIRECTION_CHARS} characters more on the pull request]` : "";
    return `MANAGER DIRECTION, \`${seat}\` (by \`${author}\`), POSTED ON THIS PULL REQUEST AFTER THE HOLD:\n${shown.split("\n").map((line) => `> ${line}`.trimEnd()).join("\n")}${cut}\n`;
  });
  const earlier = directions.length - quoted.length;
  return `A MANAGER HAS SAID SOMETHING ON THIS PULL REQUEST SINCE THE HOLD WAS TAKEN. READ IT BEFORE YOU DECIDE WHAT THE HOLD STILL SAYS.\n`
    + (earlier > 0 ? `${earlier} earlier manager direction${earlier === 1 ? "" : "s"} not quoted: read the pull request for ${earlier === 1 ? "it" : "them"}.\n` : "")
    + quoted.join("");
}

/**
 * THE WAKE: the holder is told what it holds, why the org thinks it has stopped, and the three things it can do, each a command or a field the gate reads. For a GONE holder
 * the same order carries `fallback`, so no workspace carrying the label sends it to the seat that decides, with the text of {@link decisionPrompt} and not this one.
 * The cause is written as a literal: `worker-profile.test.ts` reads it out of this file, and `pr-hold.test.ts` pins it equal to {@link HOLD_HOLDER_CAUSE}.
 * @param hold the held pull request, its holder, its reason and the directions posted on it
 * @param given what the order says about the holder
 * @param given.idleMinutes the minutes the holder has been idle
 * @param given.gone whether the holder no longer exists
 */
export function holderWakeOrder(hold: HoldFacts, { idleMinutes, gone }: { idleMinutes: number; gone: boolean }): HolderOrder {
  const { pr, holder } = hold;
  const escalateTo = escalationSeatFor(holder);
  const ref = subjectRef(pr.repoKey, pr.number);
  const mention = subjectMention(pr);
  const stage = `wake-${pr.since ?? "undated"}`;
  return {
    session: holder, cause: "hold-holder-idle",
    subject: `pr-${ref}`, discriminator: stage,
    prompt: `YOU HOLD ${mention} (\`${HOLD_PREFIX}${holder}\`)${pr.approved ? ", WHICH IS APPROVED," : ""} AND YOU HAVE BEEN IDLE FOR ${idleMinutes} MINUTES with no declared state: ${hold.reason}. `
      + "A hold stops the pull request being armed; the gate lifts one only when the condition it names is true, and nothing else lifts it but you.\n"
      + directionsText(hold.directions)
      + `IF ITS REASON IS OVER, RELEASE IT NOW: \`${releaseCommand(hold)}\`.\n`
      + "IF IT STILL STANDS, SAY SO AS A FIELD, because the terminal is not one: `atomaut worker:state blocked <row> <reason>` (the answer you wait for) or "
      + `\`atomaut worker:state waiting-review ${pr.number}\` / \`waiting-ci ${pr.number}\` (it is open and waits on that), or re-take the hold with \`pr:hold ${pr.number} --until "merged #<m>"\`, which the gate lifts itself.\n`
      + `${HOLDER_ESCALATE_MINUTES} MINUTES AFTER THIS REACHES YOU, with the hold still on and you idle, \`${escalateTo}\` is asked to decide: release it with a reason written on the pull request, or take the work over. `
      + "THE GATE NEVER REMOVES A HOLD ITSELF.",
    causeKey: `${holder}/${HOLD_HOLDER_CAUSE}/pr-${ref}/${stage}`,
    ...(gone ? { fallback: escalateTo, fallbackOnlyIfAbsent: true, fallbackPrompt: decisionPrompt(hold, { idleMinutes, gone: true }) } : {}),
  };
}

/**
 * THE MANAGER DIRECTIONS POSTED ON A HELD PULL REQUEST AFTER ITS HOLD. A holder woken with only the hold's own facts is told the old thing: a manager
 * posts "drop your hold" after the hold, and the order does not carry it.
 *
 * A comment is a direction when a manager login posted it (one of {@link MANAGER_LOGINS}) AND its LAST `decided-by` marker names a manager seat.
 * The seat is the marker's and not the login's, because one App serves all three seats. A manager comment with no marker names no seat and is not attributed to one:
 * absence is not proof. A comment at or before the hold's marker is an earlier word and is not quoted.
 * @param comments the pull request's comments, as `gh pr list --json comments` gives them
 * @param since the hold marker's date (`holdReasonOf`'s); `null`, an undated hold, quotes nothing
 * @returns oldest first
 */
export function managerDirectionsAfter(comments: unknown[], since: number | null): ManagerDirection[] {
  if (since === null) return [];
  const directions: ManagerDirection[] = [];
  for (const raw of comments) {
    const { author, body, createdAt } = raw as { author?: { login?: unknown } | null; body?: unknown; createdAt?: unknown };
    const at = Date.parse(String(createdAt ?? ""));
    const seat = decidedBy(body);
    const login = String(author?.login ?? "");
    const isUnmanagedEntry = !(at > since) || seat === null || !MANAGER_SEATS.includes(seat) || !MANAGER_LOGINS.includes(login);
    if (isUnmanagedEntry) continue;
    directions.push({ seat, author: login, body: String(body), at });
  }
  return directions.sort((a, b) => a.at - b.at);
}

/**
 * WHAT THE GATE DOES THIS TICK FOR ONE HELD PULL REQUEST'S ONE HOLDER: nothing, wake it, or ask for the decision. PURE; the listing, the declaration and the memory are
 * inputs, and `memory: null` is the instruction to forget.
 *
 * THE ORDER IS THE DESIGN. A listing that is not the whole org PROVES NOTHING (`listingIsComplete`): it is silence, and the memory is kept as it was. Then a declaration that
 * excuses the hold, which forgets everything (the holder answered). Then the holder's status: `working` and `blocked` are not idle, so a holder never woken has its idle run
 * broken, and a holder ALREADY WOKEN keeps its memory, because its wake is what made it `working` and forgetting it would wake it again, which is "once" turned into "every other
 * turn". Only then the clocks: first idle tick, then {@link HOLDER_IDLE_MINUTES} to the wake, then {@link HOLDER_ESCALATE_MINUTES} to the decision, each at most once per hold.
 *
 * A GONE HOLDER (a complete listing that does not carry its label) cannot hear a wake, so the order that would have gone to it is also the one that asks for the decision: it is
 * recorded as both, and the later step does not repeat it. NOTHING HERE LIFTS A HOLD: no code removes a label by itself, only the order's text says how.
 * @param given what the tick read about one holder of one hold
 * @param given.holder the holder's label
 * @param given.pr the held pull request
 * @param given.agents the agents the listing read, `null` when it was refused
 * @param given.declaration the holder's latest declaration, if it has one
 * @param tick the memory this hold kept from the last tick, and the time
 * @param tick.memory the memory the previous tick kept for this hold, `undefined` for none
 * @param tick.now the current time, in milliseconds
 */
export function holderStep({ holder, pr, agents, declaration }: { holder: string; pr: HeldPr; agents: { label: string; status: string }[] | null; declaration: HolderDeclaration | undefined },
  { memory, now }: { memory: HolderMemory | undefined; now: number }): HolderStep {
  const unchanged = { step: "none" as const, gone: false, idleMinutes: 0, memory: memory ?? null };
  if (agents === null || !listingIsComplete(agents)) return unchanged;
  if (declarationExcusesHold(declaration, pr)) return { ...unchanged, memory: null };
  const status = agents.find((agent) => agent.label === holder)?.status ?? null;
  const gone = status === null;
  if (!gone && !IDLE_STATUSES.includes(status)) return { ...unchanged, memory: memory?.wokenAt === undefined ? null : memory };
  return holderIdle({ memory, now, gone });
}

function holderIdle({ memory, now, gone }: { memory: HolderMemory | undefined; now: number; gone: boolean }): HolderStep {
  const idleSince = memory?.idleSince ?? now;
  const idleMinutes = Math.floor((now - idleSince) / MS_PER_HOLDER_MINUTE);
  const kept = { ...memory, idleSince };
  const result = { gone, idleMinutes };
  const none = { step: "none" as const, ...result, memory: kept };
  if (memory?.escalatedAt !== undefined) return none;
  if (memory?.wokenAt === undefined) { if (idleMinutes < HOLDER_IDLE_MINUTES) return none; return { step: "wake", ...result, memory: { ...kept, wokenAt: now, ...(gone ? { escalatedAt: now } : {}) } }; }
  if ((now - memory.wokenAt) / MS_PER_HOLDER_MINUTE < HOLDER_ESCALATE_MINUTES) return none;
  return { step: "escalate", ...result, memory: { ...kept, escalatedAt: now } };
}

/**
 * DOES THIS DECLARATION EXCUSE AN IDLE HOLDER OF THIS HOLD? A declaration is the one place a worker says what its turn ended on, and the gate reads it instead of the pane
 * (`worker-state.ts`). What it excuses is narrower than "something was declared", because a worker that declared `done` and still holds a pull request is the case this exists for:
 *   - made BEFORE the hold was taken, it describes an earlier thing and does not speak to this hold; a hold with no date cannot be compared, and is excused (an unknown is not "stale");
 *   - `blocked <row>` is the worker asking for an answer, which the org reads as a label and routes: excused;
 *   - `done` is not: the work it names is finished and the hold stands;
 *   - `waiting-ci <pr>` and `waiting-review <pr>` excuse only when they name THIS pull request, and `waiting-review` not when it is already approved (what it waits for has happened,
 *     and a held approved pull request is waiting on the hold, which is the holder's to lift).
 * @param declaration the holder's latest declaration, `undefined` when it has none
 * @param pr the held pull request
 */
export function declarationExcusesHold(declaration: HolderDeclaration | undefined, pr: HeldPr): boolean {
  if (declaration === undefined) return false;
  if (pr.since !== null && declaration.at < pr.since) return false;
  if (declaration.state === "blocked") return true;
  if (declaration.state === "done" || declaration.pr === undefined) return false;
  const names = declaration.pr.number === pr.number && (declaration.pr.repoKey === undefined || declaration.pr.repoKey === pr.repoKey);
  return names && !(declaration.state === "waiting-review" && pr.approved);
}

/**
 * THE KEY OF ONE HOLD, STABLE FOR ITS LIFE: the pull request, who holds it and the date it was taken. A hold re-taken is a new hold and starts its clocks again;
 * a hold seen on every tick is one key, which is what makes the wake once and the decision once. A hold with no date is `undated`, one key per (pull request, holder).
 * @param given the hold's pull request and holder
 * @param given.pr the held pull request
 * @param given.holder who holds it
 */
export function holdHolderKey({ pr, holder }: { pr: HeldPr; holder: string }): string {
  return `${subjectRef(pr.repoKey, pr.number)}:${holder}:${pr.since ?? "undated"}`;
}

/**
 * May anything ARM this PR? One answer for the sweep and for the per-PR job: a second copy of this check would be the same shape with a longer fuse.
 *
 * `reason` NAMES THE RULING, NOT THE STATE, when one was recorded. "Held" sends a reader to the label;
 * "held by ceo's ruling of 09:05Z — the guard keys on the field name, not the path" sends them to the
 * thing they must do. Two different faults must not print the same word, and two different REASONS for
 * one state must not either.
 * @param given what the check reads
 * @param given.labels the pull request's labels
 * @param given.holdReason the reason the hold recorded, `null` when none
 */
export function armabilityOf({ labels, holdReason = null }: { labels: string[]; holdReason?: string | null; }): { arm: boolean; reason: string; } {
  const holders = holdersOf(labels);
  if (holders.length === 0) return { arm: true, reason: "not held" };
  return {
    arm: false,
    reason: holdReason
      ? `held by ${holders.join(", ")}: ${holdReason}`
      : `held by ${holders.join(", ")} -- on a PR the \`${HOLD_PREFIX}\` label IS the hold (#266), and no `
        + "reason was recorded with it. A hold whose reason nobody wrote down is one the next person "
        + "carrying this PR current will drop in good faith",
  };
}

/**
 * THE LABEL THAT SAYS THE HOLD IS WHAT DISARMED THIS PR.
 *
 * `takeHold` disarms unconditionally, so on release the two states it must tell apart -- "this PR was
 * armed and I turned it off" and "this PR was never armed" -- have the same end state and are gone by
 * the time anyone releases. The take records which one it found, because the release cannot recover it,
 * and re-arming a PR nobody armed would be arming in the dangerous direction.
 *
 * A LABEL rather than anything in this process, because the take and the release are different
 * processes, often different sessions, often hours apart. The PR is the only thing both can read.
 */
export const REARM_LABEL = "rearm-on-release";

/**
 * ARM IS VERIFIED FROM THE STATE, NEVER THE EXIT CODE: an arm can fail with nothing in the log, and an unarmed PR is indistinguishable
 * from an armed one until the queue fails to take it. Reading `autoMergeRequest` back is what checks it.
 * A PR that merged between the arm and the read-back also reads null, and is not unarmed: reporting it so would send the operator to re-arm what already landed.
 *
 * @param prAfterArm the pull request as read back from the API after the arm
 */
export function armVerdict(prAfterArm: { autoMergeRequest?: unknown; state?: unknown; merged?: unknown; } | null): { armed: boolean; reason: string; } {
  if (isMerged(prAfterArm)) {
    return { armed: true, reason: "it MERGED -- auto-merge did its job between the arm and this read, "
      + "which is why `autoMergeRequest` reads null" };
  }
  if ((prAfterArm?.autoMergeRequest ?? null) !== null) {
    return { armed: true, reason: "auto-merge is back on: `autoMergeRequest` reads non-null" };
  }
  return {
    armed: false,
    reason: "THE HOLD IS OFF AND THE PR IS STILL UNARMED. The hold disarmed it and the release did not "
      + "put it back, so it will sit green and unmerged with nothing marking it as waiting -- a hold "
      + "that outlived its reason, and invisible, which is the pair this file exists to prevent. Re-arm "
      + "by hand with `gh pr merge --auto --merge <n>` and read `autoMergeRequest` back.",
  };
}

/**
 * HAS THIS PR ALREADY MERGED? Both verdicts need it.
 *
 * `state` comes back `MERGED` from `gh pr view --json state` and `closed` from REST's `pulls/N`, which is
 * why both spellings are checked and why REST's `merged` boolean is preferred when present: `closed`
 * alone does not distinguish a merged PR from one somebody shut.
 * @param pr the pull request as read from the API
 */
function isMerged(pr: { state?: unknown; merged?: unknown; } | null | undefined): boolean {
  if (pr?.merged === true) return true;
  return String(pr?.state ?? "").toUpperCase() === "MERGED";
}

/**
 * Did the disarm actually take? **READ THE STATE, NEVER THE EXIT CODE.**
 *
 * A hold must disarm as well as stop arming: an armed PR merges once its checks go green, whatever its label says.
 * `gh pr merge --disable-auto` can succeed on a PR that is already merging, having changed nothing, so the state is read back.
 * A merged PR also reads null, so it is not disarmed: reading it as disarmed would report a hold over a PR that has already merged.
 * A hold that labelled and failed to disarm is the most dangerous of the three states, because it LOOKS
 * held.
 *
 * @param prAfterDisarm the pull request as read back from the API
 */
export function disarmVerdict(prAfterDisarm: { autoMergeRequest?: unknown; state?: unknown; merged?: unknown; } | null): { disarmed: boolean; reason: string; } {
  if (isMerged(prAfterDisarm)) {
    return { disarmed: false, reason: "THIS PR HAS ALREADY MERGED, so there is nothing to hold. "
      + "`autoMergeRequest` reads null on a merged PR exactly as it does on a disarmed one, and treating "
      + "that as a successful disarm would report a hold over something that no longer exists." };
  }
  if ((prAfterDisarm?.autoMergeRequest ?? null) === null) {
    return { disarmed: true, reason: "auto-merge is off: `autoMergeRequest` is null" };
  }
  return {
    disarmed: false,
    reason: "THE LABEL IS ON AND AUTO-MERGE IS STILL ARMED. This PR will merge the moment its checks go "
      + "green, and it now LOOKS held to anyone reading the label. Disarm it by hand with "
      + "`gh pr merge --disable-auto <n>` and read `autoMergeRequest` back, or remove the label so the "
      + "state is at least honest.",
  };
}
