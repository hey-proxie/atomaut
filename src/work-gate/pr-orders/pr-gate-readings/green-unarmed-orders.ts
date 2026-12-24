/**
 * The one order that names every green, unheld, unarmed pull request, with the gate's count of the queue and the acceptance holds that keep
 * a pull request out of arming by hand.
 */
import { REPO } from "../../../project/project-identity.ts";
import { subjectMention, subjectRef } from "../../../review/review-attribution.ts";
import { SESSION_PREFIX } from "../../../project/project-vocabulary.ts";

/**
 * agent-org#488: WHAT THE GATE KNOWS OF THE QUEUE WHEN IT SENDS `pr-green-unarmed`, which is the fork the order's own reasoning turns on.
 * `numbers` are the pull requests still unarmed; `of` is how many CANDIDATES (green, unheld, not conflicting) the tick had and `armed` how many of them
 * the API says ARE armed; `tried` are the ones the gate ran the arming command on and which it could not arm, each with why. A bare list is "the gate
 * did not look": today's order, unchanged.
 */
export type UnarmedFacts = { numbers: number[]; of?: number; armed?: number; tried?: { number: number; why: string; }[];
  /** agent-org#1502: the ones the gate did NOT try to arm because the org-side acceptance verdict is not a pass at their head, each with why. A subset of `numbers`. */
  withheld?: { number: number; why: string; }[]; };

/**
 * ONE ORDER NAMING EVERY GREEN, UNHELD, UNARMED PULL REQUEST -- #1969, and the report that did not exist.
 *
 * WHAT IT IS FOR. `queue-stalled.ts` names every ARMED, green PR that cannot merge. Nothing named a
 * green, unheld, UNARMED one, and that is the exact state a refused arming credential produces: measured
 * 2026-09-22, #1958 and #1949 were approved, convinced, green on every job and `MERGEABLE` for 28
 * minutes with nothing in the repository able to arm either, because BOTH things that arm -- `arm` and
 * `sweep` -- read the one refused credential. They were found because a session was woken about an
 * unrelated red check and read the log.
 *
 * THE WATCHER MUST NOT SHARE THE CREDENTIAL IT WATCHES, which is `ceo`'s first constraint and the reason
 * this lands here rather than in `auto-arm.yml`. `stalled` is the standing proof of the failure: it ran
 * green throughout the outage, on the same six runs, because it asks a question the dead credential was
 * not needed for. This gate runs on the agent host under the host's own `gh` identity -- measured
 * 2026-09-23 as `a11ign-ai-workers`, while the arming PAT belongs to `DanBeckDev` (user ID 46429371, the
 * account the outage named) -- so a pool that kills arming leaves this reader alive. It never reads
 * `A11IGN_BOT_TOKEN`; that secret exists only inside Actions.
 *
 * DATA AND NOT A RED CHECK, which is `ceo`'s second constraint. A repo-wide fact charged to whichever
 * PR's event fired is #1970's defect one file over; here it is an order with a named audience.
 *
 * ONE ORDER FOR THE SET, NOT ONE PER PULL REQUEST, and this is the case where `rowOrders`'s lesson
 * inverts. A credential outage strands EVERY open PR at once, so per-PR orders would wake every session
 * in the org to hand-arm one pull request each, and none of them would see the shape. The set is also
 * what makes the cause self-clearing: keyed on the SET (`fleetBatchOrders`'s rule), it fires when the
 * membership changes and stays quiet while it does not -- a count would collide two different pairs.
 *
 * `product-manager` BECAUSE THE ROUTING RULE SAYS SO: first reader for "the queue and process ... merge
 * close-outs". Arming by hand under another account's token is `auto-arm.yml`'s own documented exception
 * for a PR auto-arm never armed, and it is a queue act rather than the author's code work.
 *
 * agent-org#488: THE GATE ARMS WHAT IT CAN BEFORE THIS IS CALLED (`settleUnarmedPrs`), so this names the pull requests it did not arm: every candidate
 * unarmed (the outage's signature, which is a manager's fork), or ones the arming command refused. `UnarmedFacts` carries the count and why; a bare list
 * is the order as it was.
 *
 * @param facts `null` when the queue read was refused -- no order, never a false all-clear
 * @param [scope] the repository these pull requests are in; the primary project's when omitted
 * @param scope.key the repository's key, for the order's subject refs
 * @param scope.repo the repository, for the hand-arm command
 */
export function greenUnarmedOrders(facts: number[] | UnarmedFacts | null, scope: { key: string; repo: string; } = { key: "", repo: REPO }): {
    session: string; cause: string; subject: string; discriminator: string;
    prompt: string; causeKey: string;
}[] {
  const normalized: UnarmedFacts = Array.isArray(facts) ? { numbers: facts } : facts ?? { numbers: [] };
  if (normalized.numbers.length === 0) return [];
  return [unarmedOrderOf(normalized, scope)];
}

function unarmedOrderOf(facts: UnarmedFacts, scope: { key: string; repo: string; }) {
  const key = facts.numbers.map((n) => subjectRef(scope.key, n)).join(".");
  return {
    session: "product-manager",
    cause: "pr-green-unarmed",
    subject: "pr-green-unarmed",
    discriminator: key,
    prompt: unarmedPromptOf(facts, scope),
    causeKey: `product-manager/pr-green-unarmed/${key}`,
  };
}

function unarmedPromptOf(facts: UnarmedFacts, scope: { key: string; repo: string; }): string {
  const { numbers: unarmed, of, armed, tried = [], withheld = [] } = facts;
  return `${unarmed.length} pull request(s) are green on every required check, NOT held, and NOTHING `
    + `HAS ARMED THEM: ${unarmed.map((n) => subjectMention({ repoKey: scope.key, number: n })).join(", ")}.\n`
    + unarmedCountText({ unarmed: unarmed.length, of, armed, tried, key: scope.key, withheld })
    + unarmedDiagnosisText()
    + unarmedRemedyText(scope.repo)
    + unarmedHoldText();
}

function unarmedDiagnosisText(): string {
  return "This is the state a refused arming credential produces, and it is invisible everywhere else: "
    + "`queue-stalled.ts` names armed PRs that cannot merge, and a green unarmed one is the mirror "
    + "nothing reported until #1969. It is read here with the HOST's identity, never the arming PAT, "
    + "so this order survives the outage it reports.\n"
    + "FIRST ASK WHETHER THE CREDENTIAL IS REFUSING, because one PR unarmed and all of them unarmed "
    + "want different acts: read the newest `arm` job log in `auto-arm.yml` -- since #1969 it prints a "
    + "`SCOPE` line saying whether the refusal is about that one PR or repository-wide, and names the "
    + "minute the pool returns.\n";
}

function unarmedRemedyText(repo: string): string {
  return "REPOSITORY-WIDE: nothing will arm anything until that minute. Arm these by hand with "
    + "`node packages/agent-org/src/pulls/arm-pr.ts --pr=<n> --repo=" + repo + "` under an identity whose "
    + "pool is alive -- the workflow's own documented exception for a PR auto-arm never armed -- and "
    + "say on #1969 that it recurred, with the window.\n"
    + "ONE PR ONLY: it is likelier that PR never got an arming event (opened while conflicting, or "
    + "reopened). Arming it is the same command.\n";
}

function unarmedHoldText(): string {
  return `IF A PR HERE SHOULD NOT MERGE, the answer is a \`hold:\` label or a \`${SESSION_PREFIX}\` label on the PR `
    + "itself -- both are read by the same predicate this order used, so it leaves this set at once. A "
    + "PR you merely skip stays in the set and this order returns unchanged.";
}

/**
 * The paragraph that carries the gate's count into the order; empty for a bare list, which is the order as it was.
 * @param counts the gate's count: how many are unarmed, of how many candidates and how many are armed, the pull requests it tried, the repository's key and the ones the acceptance verdict withheld
 * @param counts.unarmed how many pull requests are unarmed
 * @param counts.of how many candidates the tick had, or undefined when the gate did not count them
 * @param counts.armed how many of the candidates the API says are armed
 * @param counts.tried the pull requests the gate ran the arming command on, each with why it did not arm
 * @param counts.key the repository's key, for the subject refs
 * @param counts.withheld the pull requests the acceptance verdict held back, each with why
 */
function unarmedCountText({ unarmed, of, armed, tried, key, withheld = [] }: { unarmed: number; of: number | undefined; armed: number | undefined; tried: { number: number; why: string; }[]; key: string; withheld?: { number: number; why: string; }[]; }): string {
  const held = acceptanceHoldText(withheld, key);
  if (of === undefined || armed === undefined) return held;
  return `THE GATE'S COUNT: ${unarmed} of ${of} candidate(s) are unarmed and ${armed} are armed. `
    + armingOutageText(armed, tried.length)
    + triedText(tried, key)
    + held;
}

function acceptanceHoldText(withheld: { number: number; why: string; }[], key: string): string {
  if (withheld.length === 0) return "";
  return `ACCEPTANCE HOLDS ${withheld.map((t) => `${subjectMention({ repoKey: key, number: t.number })}: ${t.why}`).join("; ")}. `
    + "THESE ARE NOT UNARMED BY AN OUTAGE and are NOT to be armed by hand: the org's own check refused them, and arming by hand merges past it. "
    + "The remedy is the pull request's own (fix the Acceptance or the code and push; the verdict is read again at the new head).\n";
}

function armingOutageText(armed: number, triedCount: number): string {
  if (armed !== 0) return "At least one candidate IS armed, so the credential works and the gate armed what it could. ";
  return "NO candidate is armed, which is the signature of a refusing arming credential and not of one missed event"
    + (triedCount > 0 ? ". " : ", so the gate armed nothing: that fork is yours. ");
}

function triedText(tried: { number: number; why: string; }[], key: string): string {
  if (tried.length === 0) return "\n";
  return `It RAN THE ARMING COMMAND on ${tried.map((t) => subjectMention({ repoKey: key, number: t.number })).join(", ")} and it did not arm: `
    + `${tried.map((t) => `${subjectMention({ repoKey: key, number: t.number })}: ${t.why}`).join("; ")}.\n`;
}
