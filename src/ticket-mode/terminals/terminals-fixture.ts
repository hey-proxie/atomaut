/** The terminals held in memory, for a test (HEY-697): no program, a clock the test holds, and answers that can be lost before or after the work was done. */
import type { ListedAgent, Occupant, OpenedPane, ScreenPart, StartOrder, Terminals } from "./index.types.ts";
import type { Clock, FakeState, FakeTerminal, Launched, LosableOperation, TerminalsFixture, Work } from "./terminals-fixture.types.ts";
import { TerminalUnansweredError } from "./unanswered.ts";

/** The pids the double names for every run. */
export const FAKE_PIDS = { shell: 101, claude: 102 } as const;

/**
 * Make the double.
 * @param now the test's clock
 */
export function terminalsFixture(now: Clock = () => 0): TerminalsFixture {
  const state: FakeState = { terminals: new Map(), asked: [], lost: new Map(), refusal: null, isUnreachable: false, opened: 0, now };
  return {
    terminals: { ...listingsOver(state), ...panesOver(state), ready: async () => ask(state, "server"), start: (order) => start(state, order) },
    asked: state.asked,
    at: (pane) => terminalIn(state, pane),
    refuseStart: (reason) => { state.refusal = reason; },
    loseAnswer: (operation, when) => { state.lost.set(operation, when); },
    cutOff: () => { state.isUnreachable = true; },
  };
}

function listingsOver(state: FakeState): Pick<Terminals, "list" | "sessions" | "occupants" | "panes" | "paneOf"> {
  return {
    list: async () => (canAsk(state, "list") ? listed(state) : null),
    sessions: async () => new Map(canAsk(state, "sessions") ? sessionsOf(state) : []),
    occupants: async () => (canAsk(state, "occupants") ? occupantsOf(state) : null),
    panes: async () => { ask(state, "panes"); return state.terminals.values().map((terminal) => terminal.pane).toArray(); },
    paneOf,
  };
}

function panesOver(state: FakeState): Pick<Terminals, "read" | "prompt" | "press" | "shellPid" | "claudePid" | "close"> {
  return {
    read: async (pane, what) => { ask(state, "read"); return shownOf(terminalIn(state, pane), what); },
    prompt: async (pane, text) => answered(state, "prompt", () => prompt(terminalIn(state, pane), text)),
    press: async (pane, keys) => answered(state, "press", () => { terminalIn(state, pane).keys.push(...keys); }),
    shellPid: async (pane) => { ask(state, "shellPid"); terminalIn(state, pane); return FAKE_PIDS.shell; },
    claudePid: async (pane) => { ask(state, "claudePid"); return terminalIn(state, pane).status === "unknown" ? null : FAKE_PIDS.claude; },
    close: async (workspace) => answered(state, "close", () => close(state, workspace)),
  };
}

/** herdr's `word` for what is refused, on `stderr`, where callers read it. */
const refused = (word: string): Error => Object.assign(new Error(word), { stderr: word });

const paneOf = (workspace: string): string => `${workspace}:p1`;

/** Note the `operation` in `state`, and reject when nothing can be asked. */
function ask(state: FakeState, operation: string): void {
  if (!canAsk(state, operation)) throw new TerminalUnansweredError(`${operation} was not answered`);
}

/** Note the `operation` in `state`, and say whether anything can be asked. */
function canAsk(state: FakeState, operation: string): boolean {
  state.asked.push({ operation, at: state.now() });
  return !state.isUnreachable;
}

/** Do the `work` of `operation`, unless its answer was lost before it in `state`; reject afterwards when it was lost after. */
function answered<Result>(state: FakeState, operation: LosableOperation, work: Work<Result>): Result {
  ask(state, operation);
  return lossy(state, operation, work);
}

/** {@link answered} for an `operation` already noted in `state`: its `work`, with the answer lost as the test asked. */
function lossy<Result>(state: FakeState, operation: LosableOperation, work: Work<Result>): Result {
  const lost = state.lost.get(operation);
  state.lost.delete(operation);
  const result = lost === "before" ? undefined : work();
  if (lost !== undefined) throw new TerminalUnansweredError(`${operation} was not answered`);
  return result as Result;
}

function terminalIn(state: FakeState, pane: string): FakeTerminal {
  const found = state.terminals.values().find((terminal) => terminal.pane === pane);
  if (found === undefined) throw refused("pane_not_found");
  return found;
}

const listed = (state: FakeState): ListedAgent[] => state.terminals.values().map(({ label, status, workspace }) => ({ label, status, workspace })).toArray();

const sessionsOf = (state: FakeState): [string, string][] => state.terminals.values().flatMap(({ workspace, session }): [string, string][] => (session === null ? [] : [[workspace, session]])).toArray();

const occupantsOf = (state: FakeState): Occupant[] => state.terminals.values().map(({ workspace, label, session, status }) => ({ workspace, label, name: null, session, status })).toArray();

function shownOf({ screen, history }: FakeTerminal, what: ScreenPart): string {
  if (what.part === "screen") return screen;
  return (what.part === "screenTail" ? screen : history).split("\n").slice(-what.lines).join("\n");
}

function prompt(terminal: FakeTerminal, text: string): void {
  if (terminal.isAsking) throw refused("agent_blocked");
  terminal.prompts.push(text);
}

function close(state: FakeState, workspace: string): void {
  if (!state.terminals.delete(workspace)) throw refused("workspace_not_found");
}

async function start(state: FakeState, order: StartOrder): Promise<OpenedPane> {
  ask(state, "start");
  const terminal = openTerminal(state, order);
  await order.beforeAgent(terminal.pane);
  launch(state, terminal, order.what);
  return { workspace: terminal.workspace, pane: terminal.pane };
}

function openTerminal(state: FakeState, { name, folder, env, agentArguments }: StartOrder): FakeTerminal {
  const opened = state.opened + 1;
  Object.assign(state, { opened });
  const workspace = `w${opened}`;
  const terminal: FakeTerminal = { workspace, pane: paneOf(workspace), label: name, folder, env, agentArguments, status: "unknown", session: null, screen: "", history: "", isAsking: false, prompts: [], keys: [] };
  state.terminals.set(workspace, terminal);
  return terminal;
}

/** As herdr's: a start of the run called `what` whose answer was lost counts when the agent of `terminal` is up, and otherwise `state` closes what was opened. */
function launch(state: FakeState, terminal: FakeTerminal, what: string): void {
  try {
    lossy(state, "start", () => startAgent(state, terminal));
  } catch (error) {
    refuseUnlessUp({ state, terminal, what }, error);
  }
}

function refuseUnlessUp({ state, terminal, what }: Launched, error: unknown): void {
  if (terminal.status !== "unknown") return;
  state.terminals.delete(terminal.workspace);
  throw new Error(`herdr could not start Claude for ${what} (${(error as Error).message})`, { cause: error });
}

function startAgent(state: FakeState, terminal: FakeTerminal): void {
  const { refusal } = state;
  Object.assign(state, { refusal: null });
  if (refusal !== null) throw refused(refusal);
  Object.assign(terminal, { status: "idle", session: `session-${terminal.label}` });
}
