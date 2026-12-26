/**
 * How a started agent is waited on before an order is typed into it: the readiness and submit bounds, reading an agent's state, and the Enter that is sent when a prompt was not taken.
 */
import { herdrAgentName, herdrReason } from "../../agents/herdr-agents.ts";
import type { sleepSync } from "../../ticket-mode/seat-prompt/context-reset.ts";
import type { CommandRunner } from "../index.types.ts";
import type { AgentFacts, AgentPollStep, AgentReadingTest, AgentWaitOutcome, AgentWatch, LabelReadingState } from "./start-readiness.types.ts";

/**
 * How long a process this tick STARTED may take to report `interactive_ready` before its order is held back, and how long after the
 * prompt it may take to leave `idle` before ONE Enter is sent. Both are 30 s, the chairman's suggestion, and MEASURED against it: on the
 * live org, 2026-10-04, `agent start` returned with `interactive_ready: true` and the prompt took the agent to `working` 0.9 s later
 * (one sample, then the live run recorded on #3546), so 30 s is about thirty times the reading, not a reading itself.
 */
export const READY_BOUND_MS = 30_000;
export const SUBMIT_BOUND_MS = 30_000;

/** After the Enter this gate sent, how long the agent has to leave `idle` before the order is UNDELIVERED. */
export const ENTER_BOUND_MS = 10_000;

/** How often a started agent is re-read while the gate waits on it. */
const START_POLL_MS = 500;

/**
 * THE STATES THAT SAY A PROMPT WAS TAKEN. A prompt typed into the box and never submitted leaves herdr reading `idle` with
 * `state_change_seq` unmoved (measured: typed text, 0.5 s later `idle`, same seq), so "not `idle`" is the observable. A turn that was
 * taken and has already ended reads `done`, which counts: a fast reply must not be mistaken for a lost one.
 */
const PROMPT_TAKEN = new Set(["working", "blocked", "done"]);

/**
 * Whether an agent's status is one of {@link PROMPT_TAKEN}: the prompt was taken.
 * @param facts the agent's status, as herdr reports it
 */
const isPromptTaken: AgentReadingTest = (facts) => PROMPT_TAKEN.has(facts.status);

/**
 * Has this STARTED agent reached the point where a prompt will be submitted, or why not (#3546, done-when 1)? `agent start` returning is
 * not it: a prompt sent before herdr reports `interactive_ready` can be typed and never submitted. Nothing is typed until it does.
 *
 * @param run runs a herdr command and returns what it printed
 * @param label the roster label of the started seat
 * @param sleep waits ms between polls of herdr
 * @returns why the order is held back, or `null` when the agent is ready
 */
export function notReadyWhy(run: CommandRunner, label: string, sleep: typeof sleepSync): string | null {
  const ready = pollAgent(run, label, { met: (f) => f.ready && f.status === "idle", boundMs: READY_BOUND_MS, sleep });
  return ready.met ? null : `"${label}" started but herdr never reported it interactive-ready within ${READY_BOUND_MS / 1000}s `
    + `(${ready.last}); nothing was typed`;
}

/**
 * Re-read `label` every {@link START_POLL_MS} until `met` holds of what herdr says, or `boundMs` has gone by. The bound is the SUM OF
 * THE WAITS, injected like {@link clearContext}'s settle, so a test does not pay it and a real call is bounded to a little over it.
 *
 *
 * @param run runs a herdr command and returns what it printed
 * @param label the roster label of the seat
 * @param watch what to wait for, and for how long
 * @param watch.met whether herdr's reading is the one waited for
 * @param watch.boundMs how long to wait, in milliseconds
 * @param watch.sleep waits ms between polls of herdr
 * @returns `last` is the final reading, or why there was none
 */
function pollAgent(run: CommandRunner, label: string, { met, boundMs, sleep }: AgentWatch): AgentWaitOutcome {
  for (let waited = 0; ; waited += START_POLL_MS) {
    const outcome = pollStep({ run, label, met, atBound: waited >= boundMs, sleep });
    if (outcome !== null) return outcome;
  }
}

function pollStep({ run, label, met, atBound, sleep }: AgentPollStep): AgentWaitOutcome | null {
  const { facts, last } = readLabelState(run, label);
  if (facts !== null && met(facts)) return { met: true };
  if (atBound) return { met: false, last };
  sleep(START_POLL_MS);
  return null;
}

function readLabelState(run: CommandRunner, label: string): LabelReadingState {
  try {
    const facts = readAgent(run, label);
    return { facts, last: `${facts.status}, interactive_ready=${facts.ready}` };
  } catch (error) {
    return { facts: null, last: `unreadable: ${herdrReason(error)}` };
  }
}

/**
 * Read one agent: `{status, ready}`. THROWS when herdr cannot answer, and the caller says what that cost.
 * @param run runs a herdr command and returns what it printed
 * @param label the roster label of the agent
 */
export function readAgent(run: CommandRunner, label: string): AgentFacts {
  const agent = JSON.parse(run(["--session", "org", "agent", "get", herdrAgentName(label)]))?.result?.agent;
  if (agent === undefined) throw new Error("herdr's answer named no agent");
  return { status: String(agent.agent_status), ready: agent.interactive_ready === true };
}

/**
 * Did the agent TAKE the prompt just sent (#3546, done-when 2)? Waits {@link SUBMIT_BOUND_MS} for it to leave `idle`; if it has not, the text
 * is in the box unsubmitted (a newline landed where the submit should have), so the gate sends ONE Enter and waits {@link ENTER_BOUND_MS}.
 * The Enter is sent only on that evidence: an agent that went `working` is never sent one, or it would submit an empty line into its first turn.
 *
 * @param run runs a herdr command and returns what it printed
 * @param label the roster label of the seat
 * @param sleep waits ms between polls of herdr
 * @returns why the order is UNDELIVERED, or `null` when the agent took it
 */
export function untakenWhy(run: CommandRunner, label: string, sleep: typeof sleepSync): string | null {
  if (pollAgent(run, label, { met: isPromptTaken, boundMs: SUBMIT_BOUND_MS, sleep }).met) return null;
  const refusal = sendEnter(run, label);
  if (refusal !== null) return refusal;
  const after = pollAgent(run, label, { met: isPromptTaken, boundMs: ENTER_BOUND_MS, sleep });
  return after.met ? null : `"${label}" never started a turn: still ${after.last} ${ENTER_BOUND_MS / 1000}s after one Enter, `
    + `${SUBMIT_BOUND_MS / 1000}s after its prompt`;
}

function sendEnter(run: CommandRunner, label: string): string | null {
  try {
    run(["--session", "org", "agent", "send-keys", herdrAgentName(label), "enter"]);
    return null;
  } catch (error) {
    return `"${label}" stayed idle ${SUBMIT_BOUND_MS / 1000}s after its prompt and the Enter was refused (${herdrReason(error)})`;
  }
}
