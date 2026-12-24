// @ts-check
// eslint-disable-next-line clean-code-book/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- a herdr held in memory; nothing is spawned
/**
 * This herdr lives in a module of its own, apart from `pool-fixture.ts`, because that file imports `node:test`'s hooks, which a command must not load.
 */

/** The `herdr agent` verbs that take an agent target. */
const TARGETED = ["prompt", "read", "send-keys", "get"];

/** A pane id, as herdr names a workspace's panes: `w1:p1`. */
const PANE_ID = /^w\d+:p\d+$/;

/**
 * A herdr that opens a workspace per `workspace create`, lists the status a test sets per label, and records every call. Like herdr 0.9.3 it lists every Claude agent with no name and answers
 * `agent_not_found` to an agent addressed by anything but its pane (A11-279). `screens` is what each pane shows, by pane id, to `agent read` and to `pane read`; a pane not in it shows nothing. `envs` is the environment each pane's Claude was given by
 * `workspace create --env`, by pane id; {@link restoreWithoutEnvironment} empties them, as herdr's restore of a pane does (it keeps the directory and the session, not the `--env`). A closed workspace's pane is gone.
 * A status left set for a closed run stays in that run's own workspace, since herdr numbers the workspaces it opens in the order asked, and another run may hold the `w<digits>` of the same label now.
 * `sessionless` makes `agent list` report no Claude session for any agent, as herdr does for one it could not read the session of.
 * @param status the agent status each label reports, which a test sets and changes
 */
export function fakeHerdr(status: Map<string, string>) {
  const state = freshHerdrState(status);
  return {
    run: (args: string[]): string => runHerdrCall(state, args),
    calls: state.calls, closing: state.closing, reading: state.reading, screens: state.screens,
    envs: state.envs, sessionless: state.sessionless,
    loseSessions: (): void => {
      state.sessionless.on = true;
    },
    restoreWithoutEnvironment: (): void => restoreEnvironments(state),
  };
}

type FakeHerdrState = {
  status: Map<string, string>;
  calls: string[][];
  closing: { refusal: string | null };
  reading: { refusal: string | null };
  screens: Map<string, string>;
  envs: Map<string, Record<string, string>>;
  sessionless: { on: boolean };
  opened: Map<string, string>;
  closed: Map<string, string>;
  nextWorkspace: () => number;
};

function freshHerdrState(status: Map<string, string>): FakeHerdrState {
  let made = 0;
  return {
    status, calls: [], closing: { refusal: null }, reading: { refusal: null },
    screens: new Map(), envs: new Map(), sessionless: { on: false },
    opened: new Map(), closed: new Map(), nextWorkspace: () => (made += 1),
  };
}

function runHerdrCall(state: FakeHerdrState, args: string[]): string {
  state.calls.push(args);
  heldRefusals(state, args);
  const target = agentTargetOf(args);
  refuseUnknownTarget(target);
  return answerOf(state, args, target);
}

function heldRefusals(state: FakeHerdrState, args: string[]): void {
  if (state.closing.refusal !== null && args.includes("workspace") && args.includes("close")) throw Object.assign(new Error("herdr exited 1"), { stdout: JSON.stringify({ error: { message: state.closing.refusal } }) });
  if (state.reading.refusal !== null && args.includes("agent") && args.includes("read")) throw Object.assign(new Error("herdr exited 1"), { stdout: JSON.stringify({ error: { message: state.reading.refusal } }) });
}

function refuseUnknownTarget(target: string | undefined): void {
  if (target !== undefined && !PANE_ID.test(target)) throw Object.assign(new Error("herdr exited 1"), { stderr: `agent target ${target} not found\n`, stdout: JSON.stringify({ error: { code: "agent_not_found", message: `agent target ${target} not found` } }) });
}

function answerOf(state: FakeHerdrState, args: string[], target: string | undefined): string {
  if (args.includes("read")) return readStep(state, args, target);
  if (args.includes("create")) return createStep(state, args);
  if (args.includes("workspace") && args.includes("close")) return closeStep(state, args);
  if (args.includes("agent") && args.includes("list")) return agentListStep(state);
  if (args.includes("list")) return listStep(state);
  return JSON.stringify({ type: "ok" });
}

function readStep(state: FakeHerdrState, args: string[], target: string | undefined): string {
  const shown = target ?? paneReadOf(args);
  return shown === undefined ? "" : state.screens.get(shown) ?? "";
}

function createStep(state: FakeHerdrState, args: string[]): string {
  const next = state.nextWorkspace();
  state.opened.set(String(args[args.indexOf("--label") + 1]), `w${next}`);
  state.envs.set(`w${next}:p1`, Object.fromEntries(args.flatMap((arg, at) => (args[at - 1] === "--env" ? [[arg.slice(0, arg.indexOf("=")), arg.slice(arg.indexOf("=") + 1)]] : []))));
  return JSON.stringify({ result: { root_pane: { pane_id: `w${next}:p1` }, workspace: { workspace_id: `w${next}` } } });
}

function closeStep(state: FakeHerdrState, args: string[]): string {
  const id = String(args[args.indexOf("close") + 1]);
  state.envs.delete(`${id}:p1`);
  for (const [label, workspace] of state.opened) {
    if (workspace === id) moveToClosed(state, label, id);
  }
  return JSON.stringify({ type: "ok" });
}

function moveToClosed(state: FakeHerdrState, label: string, id: string): void {
  state.opened.delete(label);
  state.closed.set(label, id);
}

function agentListStep(state: FakeHerdrState): string {
  const own = [...state.status].map(([label, s]) => ({ name: null, workspace_id: workspaceOf(state, label), ...(state.sessionless.on ? {} : { agent_session: { value: `session-${label}` } }), agent_status: s }));
  return JSON.stringify({ result: { agents: own } });
}

function listStep(state: FakeHerdrState): string {
  return JSON.stringify({ result: { workspaces: [...state.status].map(([label, s]) => ({ label, agent_status: s, workspace_id: workspaceOf(state, label) })) } });
}

function workspaceOf(state: FakeHerdrState, label: string): string {
  return state.opened.get(label) ?? state.closed.get(label) ?? `w${label.replace(/\D/g, "")}`;
}

function restoreEnvironments(state: FakeHerdrState): void {
  for (const pane of state.envs.keys()) state.envs.set(pane, {});
}

/**
 * The pane a `herdr pane read <pane>` call names in `args`: the board reads a pane's status line this way, and an agent's screen is the same pane's.
 * @param args the arguments of one herdr call
 */
function paneReadOf(args: readonly string[]): string | undefined {
  const at = args.indexOf("pane");
  return at !== -1 && args[at + 1] === "read" ? args[at + 2] : undefined;
}

/**
 * The agent target of an `agent <verb> <target>` call in `args`, or undefined for any other call.
 * @param args the arguments of one herdr call
 */
function agentTargetOf(args: readonly string[]): string | undefined {
  const at = args.indexOf("agent");
  return at !== -1 && TARGETED.includes(args[at + 1] ?? "") ? args[at + 2] : undefined;
}
