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
  const calls: string[][] = [];
  const closing: { refusal: string | null } = { refusal: null };
  const reading: { refusal: string | null } = { refusal: null };
  const screens = new Map<string, string>();
  const envs = new Map<string, Record<string, string>>();
  const sessionless = { on: false };
  const opened = new Map<string, string>();
  const closed = new Map<string, string>();
  const workspaceOf = (label: string): string => opened.get(label) ?? closed.get(label) ?? `w${label.replace(/\D/g, "")}`;
  let next = 0;
  const heldRefusals = (args: string[]): void => {
    if (closing.refusal !== null && args.includes("workspace") && args.includes("close")) throw Object.assign(new Error("herdr exited 1"), { stdout: JSON.stringify({ error: { message: closing.refusal } }) });
    if (reading.refusal !== null && args.includes("agent") && args.includes("read")) throw Object.assign(new Error("herdr exited 1"), { stdout: JSON.stringify({ error: { message: reading.refusal } }) });
  };
  const readStep = (args: string[], target: string | undefined): string => {
    const shown = target ?? paneReadOf(args);
    return shown === undefined ? "" : screens.get(shown) ?? "";
  };
  const createStep = (args: string[]): string => {
    next += 1;
    opened.set(String(args[args.indexOf("--label") + 1]), `w${next}`);
    envs.set(`w${next}:p1`, Object.fromEntries(args.flatMap((arg, at) => (args[at - 1] === "--env" ? [[arg.slice(0, arg.indexOf("=")), arg.slice(arg.indexOf("=") + 1)]] : []))));
    return JSON.stringify({ result: { root_pane: { pane_id: `w${next}:p1` }, workspace: { workspace_id: `w${next}` } } });
  };
  const closeStep = (args: string[]): string => {
    const id = String(args[args.indexOf("close") + 1]);
    envs.delete(`${id}:p1`);
    for (const [label, workspace] of opened) {
      if (workspace !== id) continue;
      opened.delete(label);
      closed.set(label, id);
    }
    return JSON.stringify({ type: "ok" });
  };
  const agentListStep = (): string => {
    const own = [...status].map(([label, s]) => ({ name: null, workspace_id: workspaceOf(label), ...(sessionless.on ? {} : { agent_session: { value: `session-${label}` } }), agent_status: s }));
    return JSON.stringify({ result: { agents: own } });
  };
  const listStep = (): string => JSON.stringify({ result: { workspaces: [...status].map(([label, s]) => ({ label, agent_status: s, workspace_id: workspaceOf(label) })) } });
  const run = (args: string[]): string => {
    calls.push(args);
    heldRefusals(args);
    const target = agentTargetOf(args);
    if (target !== undefined && !PANE_ID.test(target)) throw Object.assign(new Error("herdr exited 1"), { stderr: `agent target ${target} not found\n`, stdout: JSON.stringify({ error: { code: "agent_not_found", message: `agent target ${target} not found` } }) });
    if (args.includes("read")) return readStep(args, target);
    if (args.includes("create")) return createStep(args);
    if (args.includes("workspace") && args.includes("close")) return closeStep(args);
    if (args.includes("agent") && args.includes("list")) return agentListStep();
    if (args.includes("list")) return listStep();
    return JSON.stringify({ type: "ok" });
  };
  const restoreWithoutEnvironment = (): void => { for (const pane of envs.keys()) envs.set(pane, {}); };
  const loseSessions = (): void => { sessionless.on = true; };
  return { run, calls, closing, reading, screens, envs, sessionless, loseSessions, restoreWithoutEnvironment };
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
