import { ageOf, EVIDENCE_CHARS, evidenceRefusal } from "../../../src/ticket-mode/after-merge/checks.ts";
import type { Answer } from "../api/answer.types.ts";
import type { AfterMergeCheck, CheckAnswer, CheckResult } from "../api/types.ts";
import { useShell } from "../shell/ShellProvider.tsx";

const RUNNER_WORDS: Readonly<Record<AfterMergeCheck["runner"], string>> = { session: "the session (retired)", person: "you", board: "the board", agent: "a verifier run" };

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

/**
 * What an open row says of its check: "Runs it: <owner> · <runner> · <age>", then the escalation item a Needs-you check is on, and "overdue" once it is. PURE.
 * @param check the open check
 * @param now the current time in milliseconds, for the check's age
 */
export const openMeta = (check: AfterMergeCheck, now: number): string =>
  [`Runs it: ${check.owner}`, runnerText(check), ageOf(check.listedAt, now), needsYouOf(check), check.overdue === true ? "overdue" : null].filter((part) => part !== null).join(" · ");

/** A row's three closes, in the order its buttons are drawn, each with the button's words and the question its field asks. */
export const CLOSES: readonly Readonly<{ result: CheckResult; button: string; question: string }>[] = [
  { result: "passed", button: "Passed", question: "What did you see?" },
  { result: "failed", button: "Failed", question: "What did you see?" },
  { result: "superseded", button: "Superseded", question: "Why is it superseded?" },
];

/**
 * Whether a field's text can be sent: one line of 1 to {@link EVIDENCE_CHARS} characters, as the board takes it. PURE.
 * @param text the field's text, as typed
 */
export const sendable = (text: string): boolean => evidenceRefusal(text) === null;

export { EVIDENCE_CHARS };

/** A row's posts: each resolves to null once the board took it (and the queue is read again, so the row leaves), or to the board's sentence when it refused. */
export type AfterMergeActions = Readonly<{
  close: (id: string, result: CheckResult, evidence: string) => Promise<string | null>;
  decide: (id: string, writer: string | null) => Promise<string | null>;
}>;

/** A person's closes and follow-ups, posted with `by: "person"` to the instance shown. */
export function useAfterMergeActions(): AfterMergeActions {
  const { client, queue } = useShell();
  const settled = (answer: Answer<CheckAnswer>): string | null => {
    if (!answer.ok) return answer.refusal;
    queue.refresh();
    return null;
  };
  return {
    close: async (id, result, evidence) => settled(await client.closeCheck(id, { result, evidence, by: "person" })),
    decide: async (id, writer) => settled(await client.decideFollowUp(id, writer)),
  };
}
