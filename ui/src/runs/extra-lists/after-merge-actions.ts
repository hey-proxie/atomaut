import { evidenceRefusal } from "../../../../src/ticket-mode/after-merge/checks.ts";
import { ageOf } from "../../../../src/ticket-mode/after-merge/checks/standing.ts";
import { parkDays } from "../../../../src/ticket-mode/after-merge/due/park.ts";
import type { Answer } from "../../api/answer.types.ts";
import type { AfterMergeCheck, CheckAnswer } from "../../api/types.ts";
import { useShell } from "../../shell/ShellProvider.tsx";
import type { AfterMergeActions, CloseOption, PostCheck } from "./after-merge-actions.types.ts";

export { EVIDENCE_CHARS } from "../../../../src/ticket-mode/after-merge/checks.ts";

const RUNNER_WORDS: Readonly<Record<AfterMergeCheck["runner"], string>> = { session: "the session (retired)", person: "you", board: "the board", agent: "a verifier run", ticket: "a follow-up ticket" };

/**
 * Who runs a check, as its row says it: "you" for the checks the list shows, and the org's runners for any other. PURE.
 * @param check the check whose runner is named
 * @param check.runner who runs it: the session, the person, the board or an agent
 */
export const runnerText = ({ runner }: Pick<AfterMergeCheck, "runner">): string => RUNNER_WORDS[runner];

/**
 * The escalation item a row waits on the person for, or null: an instance older than the escalation step sends no `needsYou`, and its rows wait on no one. PURE.
 * @param check the check whose escalation item is wanted
 */
export const needsYouOf = (check: AfterMergeCheck): string | null => check.needsYou ?? null;

/** Whether Later is offered on the row of `check`: the board says it takes a park of it. An older instance says nothing, and would refuse one. PURE. */
export const isParkable = (check: AfterMergeCheck): boolean => check.parkable === true;

/** Whether `until`, as the date input holds it, is a day a check may be parked until at `now`. PURE. */
export function isParkDay(until: string, now: number): boolean {
  const { first, last } = parkDays(now);
  return until >= first && until <= last;
}

/**
 * What an open row says of its check: "Runs it: <owner> · <runner> · <age>", then the escalation item a Needs-you check is on, and "overdue" once it is, or, for a parked one, when it comes back and why. PURE.
 * @param check the open check
 * @param now the current time in milliseconds, for the check's age
 */
export const openMeta = (check: AfterMergeCheck, now: number): string =>
  [`Runs it: ${check.owner}`, runnerText(check), ageOf(check.listedAt, now), needsYouOf(check), check.overdue === true ? "overdue" : null, check.parked === undefined ? null : `waits until ${check.parked.until}: ${check.parked.why}`].filter((part) => part !== null).join(" · ");

/** A row's three closes and its park, in the order its buttons are drawn, each with the button's words and the question its field asks. */
export const CLOSES: readonly CloseOption[] = [
  { result: "passed", button: "Passed", question: "What did you see?" },
  { result: "failed", button: "Failed", question: "What did you see?" },
  { result: "superseded", button: "Superseded", question: "Why is it superseded?" },
  { result: "later", button: "Later", question: "Why does it wait?" },
];

/**
 * Whether a field's text can be sent: one line of 1 to {@link EVIDENCE_CHARS} characters, as the board takes it. PURE.
 * @param text the field's text, as typed
 */
export const isSendable = (text: string): boolean => evidenceRefusal(text) === null;

/** A person's closes, parks and follow-ups, posted with `by: "person"` to the instance shown. */
export function useAfterMergeActions(): AfterMergeActions {
  const { client, queue } = useShell();
  const settled = (answer: Answer<CheckAnswer>): string | null => {
    if (!answer.ok) return answer.refusal;
    queue.refresh();
    return null;
  };
  const post: PostCheck = async (id, sent) => settled(await client.closeCheck(id, sent));
  return actionsOf(post, async (id, writer) => settled(await client.decideFollowUp(id, writer)));
}

/** The actions over `post`, which sends a close or a park, and `decide`, which records a follow-up. PURE. */
function actionsOf(post: PostCheck, decide: AfterMergeActions["decide"]): AfterMergeActions {
  return {
    close: (id, result, evidence) => post(id, { result, evidence, by: "person" }),
    park: (id, until, evidence) => post(id, { result: "later", evidence, until, by: "person" }),
    decide,
  };
}
