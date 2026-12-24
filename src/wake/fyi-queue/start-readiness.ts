/**
 * How a started agent is waited on before an order is typed into it: the readiness and submit bounds, reading an agent's state, and the Enter that is sent when a prompt was not taken.
 */
import { herdrAgentName, herdrReason } from "../../agents/herdr-agents.ts";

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
 * Has this STARTED agent reached the point where a prompt will be submitted, or why not (#3546, done-when 1)? `agent start` returning is
 * not it: a prompt sent before herdr reports `interactive_ready` can be typed and never submitted. Nothing is typed until it does.
 *
 * @param run runs a herdr command and returns what it printed
 * @param label the roster label of the started seat
 * @param sleep waits ms between polls of herdr
 * @returns why the order is held back, or `null` when the agent is ready
 */
export function notReadyWhy(run: (args: string[]) => string, label: string, sleep: (ms: number) => void): string | null {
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
function pollAgent(run: (args: string[]) => string, label: string, { met, boundMs, sleep }: { met: (facts: { status: string; ready: boolean; }) => boolean; boundMs: number; sleep: (ms: number) => void; }): { met: true; } | { met: false; last: string; } {
  for (let waited = 0; ; waited += START_POLL_MS) {
    const outcome = pollStep({ run, label, met, atBound: waited >= boundMs, sleep });
    if (outcome !== null) return outcome;
  }
}

function pollStep({ run, label, met, atBound, sleep }: { run: (args: string[]) => string; label: string; met: (facts: { status: string; ready: boolean; }) => boolean; atBound: boolean; sleep: (ms: number) => void; }): { met: true; } | { met: false; last: string; } | null {
  const { facts, last } = readLabelState(run, label);
  if (facts !== null && met(facts)) return { met: true };
  if (atBound) return { met: false, last };
  sleep(START_POLL_MS);
  return null;
}

function readLabelState(run: (args: string[]) => string, label: string): { facts: { status: string; ready: boolean; } | null; last: string; } {
  try {
    const facts = readAgent(run, label);
    return { facts, last: `${facts.status}, interactive_ready=${facts.ready}` };
  } catch (err) {
    return { facts: null, last: `unreadable: ${herdrReason(err)}` };
  }
}

/**
 * Read one agent: `{status, ready}`. THROWS when herdr cannot answer, and the caller says what that cost.
 * @param run runs a herdr command and returns what it printed
 * @param label the roster label of the agent
 */
export function readAgent(run: (args: string[]) => string, label: string): { status: string; ready: boolean; } {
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
export function untakenWhy(run: (args: string[]) => string, label: string, sleep: (ms: number) => void): string | null {
  const taken = (f: { status: string; }) => PROMPT_TAKEN.has(f.status);
  if (pollAgent(run, label, { met: taken, boundMs: SUBMIT_BOUND_MS, sleep }).met) return null;
  const refusal = sendEnter(run, label);
  if (refusal !== null) return refusal;
  const after = pollAgent(run, label, { met: taken, boundMs: ENTER_BOUND_MS, sleep });
  return after.met ? null : `"${label}" never started a turn: still ${after.last} ${ENTER_BOUND_MS / 1000}s after one Enter, `
    + `${SUBMIT_BOUND_MS / 1000}s after its prompt`;
}

function sendEnter(run: (args: string[]) => string, label: string): string | null {
  try {
    run(["--session", "org", "agent", "send-keys", herdrAgentName(label), "enter"]);
    return null;
  } catch (err) {
    return `"${label}" stayed idle ${SUBMIT_BOUND_MS / 1000}s after its prompt and the Enter was refused (${herdrReason(err)})`;
  }
}
