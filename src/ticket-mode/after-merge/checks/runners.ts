// @ts-check
/**
 * Who runs a check: the words for each runner, the owner a line may name, and when only a plan may give a line its runner.
 */
import { RUNNER_PREFIX } from "../../brief-text/ticket-lines/done-when.ts";
import type { RecordedRunner, Runner } from "../check-record.types.ts";

const RUNNER_PHRASE: Readonly<Record<RecordedRunner, string>> = { board: "run by the board", agent: "run by an agent", ticket: "answered by a follow-up ticket", person: "run by the person", session: "run by the session (retired)" };

/**
 * The words a row says for a check whose line names no one: who its `runner` is. PURE.
 * @param runner the check's runner
 */
export const runnerPhrase = (runner: RecordedRunner): string => RUNNER_PHRASE[runner];

/**
 * The owner a row may print: `owner` unless it is absent or the word "Runner", which older records hold for a `Runner: agent.` line and which names nobody. Null when it names no one. PURE.
 * @param owner the owner the line names, or null when it names none
 */
export const namedOwner = (owner: string | null): string | null => (owner === null || owner === RUNNER_PREFIX ? null : owner);

/** Whether an owner names a session or a host the session works on ("Chairman session", "On the agents host"). Such an owner runs nothing any more (A11-302): a line that names one is given a runner by the plan. */
export const SESSION_OWNER = /\bsession\b|^On\s/i;

/**
 * Who runs a line no plan names a runner for: an agent. A verifier run reads the line and does what it says, or closes it superseded with its reason; the person's session is no runner (A11-302), and a `person` runner needs an item of
 * the escalation list, which only a plan names.
 */
export const UNPLANNED_RUNNER: Runner = "agent";

/** Whether an owner names the person themself. */
const PERSON_OWNER = /^(?:the\s+)?(?:chairman|person)$/i;

/**
 * Whether a line with this owner must be given its runner by the plan: it names nobody, a session or a host the session works on, or the person, so an older check waited on the session or the person. Any other named role
 * ("The release manager") runs as an agent unless the plan says otherwise. PURE.
 * @param owner the owner the line names, or null when it names none
 */
export const isPlannedRunnerNeeded = (owner: string | null): boolean => owner === null || SESSION_OWNER.test(owner) || PERSON_OWNER.test(owner);
