// @ts-check
/**
 * This file must import nothing that imports wake.ts, since wake.ts already imports claim-stall.ts and a cycle would follow.
 * It stays out of ./lib/, whose listing agent-org-outward-edges.test.ts pins exactly.
 */
import { HERDR_AGENT_RULE, derivedName } from "../derived-name.ts";
import { defaultRun, defaultRunAsync, herdrAnswer, herdrRun, herdrRunAsync, programFailure } from "../herdr-agents/herdr-runner.ts";
import { markPaneless, markPanelessAsync, sayPaneless } from "../herdr-agents/paneless-marking.ts";
import type { ListedAgent } from "../herdr-agents/paneless-marking.types.ts";
import { herdrReason } from "../herdr-agents/herdr-refusals.ts";
import { NO_SESSION_BUS, SESSION_BUS_ENV } from "../lib/session-bus.ts";
import { privateTmpEnv, TMPDIR_ENV } from "../test-host/session-tmp.ts";

export { herdrAnswer, herdrRun, herdrRunAsync, programFailure, type ListedAgent };
export { firstLine, herdrReason, herdrRefusal, herdrStartRefusal, herdrStartRefusalReason, REFUSAL_EXCERPT } from "../herdr-agents/herdr-refusals.ts";

/** The herdr session the org runs in, and the default of every call in this file. */
export const ORG_SESSION = "org";

/** Which herdr session a call is made in. Absent means {@link ORG_SESSION}. */
export type SessionOption = { session?: string };

/** The options of {@link openPane}: the session, and the base the pane's private `TMPDIR` is made under (`session-tmp.ts`), when the caller gives its panes one. */
export type PaneOption = SessionOption & { tmpBase?: string };

/** The options of {@link agentStartArgs}: the pane it starts in, what reaches the agent, and the session. */
type AgentStartOptions = SessionOption & { pane: string; agentTail: string[]; };

/** The options of {@link openPane} and {@link openPaneAsync}: the pane's environment and directory, then {@link PaneOption}. */
type OpenPaneOptions = PaneOption & { env: Record<string, string>; cwd?: string; };


/**
 * Where the paneless line goes by default: the stderr the gate's own `GATE:` lines go to.
 *
 * @param line the line to write
 */
const defaultSay = (line: string) => process.stderr.write(`${line}\n`);

/**
 * Every workspace herdr knows, as `{ label, status }`, or `null` when herdr could not be asked.
 *
 * `null` and `[]` are different answers and must stay different: `[]` is "herdr answered, and the org has no workspaces", which is a real and reportable state;
 * `null` is "herdr did not answer", which must never read as an empty org. That would report every order as undeliverable and, worse, read as quiet.
 *
 * A closed workspace's label is absent from herdr's list, not listed with a closed status.
 *
 * An entry whose pane herdr no longer has is still LISTED, in status `unknown`, and marked `paneless: true` (see {@link markPaneless}). Presence decides "a seat exists",
 * so dropping it here would read a live seat as absent and start a second one.
 *
 * @param run the herdr call, the real one unless a test hands it another
 * @param options the session to list, and where the paneless line goes
 * @param options.session the herdr session to list
 * @param options.say takes the one line {@link sayPaneless} writes; the default is stderr
 * @returns the listed workspaces, or null when herdr did not answer
 */
export function readAgents(run: (args: string[]) => string = defaultRun, { session = ORG_SESSION, say = defaultSay }: SessionOption & { say?: (line: string) => void; } = {}): ListedAgent[] | null {
  const raw = listingAnswer(run, session);
  const listing = raw === null ? null : parseListing(raw);
  if (listing === null) return null;
  const { agents, panes } = listing;
  if (agents.some((a) => a.status === "unknown")) markPaneless({ agents, panes, run, session });
  sayPaneless(agents.filter((a) => a.paneless === true), say);
  return agents;
}

/**
 * {@link readAgents} without holding the loop: the same answers (`null` and `[]` kept distinct, `paneless` marked, the paneless line said once per change), over an async runner.
 * The parsing and the marking rule are the synchronous form's own; only the awaited calls are written twice. The pane reads go one after another, as they do there.
 *
 * @param run the herdr call, the real one unless a test hands it another
 * @param options the session to list, and where the paneless line goes
 * @param options.session the herdr session to list
 * @param options.say takes the one line {@link sayPaneless} writes; the default is stderr
 * @returns the listed workspaces, or null when herdr did not answer
 */
export async function readAgentsAsync(run: (args: string[]) => Promise<string> = defaultRunAsync, { session = ORG_SESSION, say = defaultSay }: SessionOption & { say?: (line: string) => void; } = {}): Promise<ListedAgent[] | null> {
  const raw = await listingAnswerAsync(run, session);
  const listing = raw === null ? null : parseListing(raw);
  if (listing === null) return null;
  const { agents, panes } = listing;
  if (agents.some((a) => a.status === "unknown")) await markPanelessAsync({ agents, panes, run, session });
  sayPaneless(agents.filter((a) => a.paneless === true), say);
  return agents;
}

/**
 * The arguments of the one listing call.
 *
 * @param session the herdr session to list
 */
const listArgs = (session: string) => ["--session", session, "workspace", "list"];

/**
 * What herdr answered to the listing call, or `null` when the call failed.
 *
 * @param run the herdr call
 * @param session the herdr session to list
 */
function listingAnswer(run: (args: string[]) => string, session: string): string | null {
  try {
    return run(listArgs(session));
  } catch {
    return null;
  }
}

/**
 * {@link listingAnswer} over an async runner.
 *
 * @param run the herdr call, over an async runner
 * @param session the herdr session to list
 */
async function listingAnswerAsync(run: (args: string[]) => Promise<string>, session: string): Promise<string | null> {
  try {
    return await run(listArgs(session));
  } catch {
    return null;
  }
}

/**
 * Herdr's `workspace list` answer as the agents it lists and each one's root pane, or `null` when it is not a listing. PURE.
 *
 * @param raw herdr's answer, as text
 */
function parseListing(raw: string): { agents: ListedAgent[]; panes: Map<string, string> } | null {
  try {
    return listingOfWorkspaces(JSON.parse(raw)?.result?.workspaces);
  } catch {
    return null;
  }
}

/**
 * The agents and the root panes of herdr's listed workspaces, or `null` when the workspaces are not a list. PURE.
 *
 * @param workspaces the `result.workspaces` of herdr's answer
 */
function listingOfWorkspaces(workspaces: unknown): { agents: ListedAgent[]; panes: Map<string, string> } | null {
  if (!Array.isArray(workspaces)) return null;
  const agents = workspaces.map((w) => ({ label: String(w.label ?? ""), status: String(w.agent_status ?? "unknown"), ...(typeof w?.workspace_id === "string" ? { workspace: w.workspace_id } : {}) }));
  const panes = new Map(workspaces.flatMap((w): [string, string][] => (typeof w?.workspace_id === "string" ? [[String(w.label ?? ""), rootPaneOf(w.workspace_id)]] : [])));
  return { agents, panes };
}

/**
 * A workspace's root pane, by herdr's own naming: every agent's pane is `<workspace>:p1`, and `openPane` takes the root pane from `workspace create`.
 * A pane named this way that herdr does not have is then `pane_not_found` and marks nothing else, so a convention that ever failed would leave an agent unmarked, never ended.
 *
 * @param workspace the workspace's id
 */
export function rootPaneOf(workspace: string): string {
  return `${workspace}:p1`;
}

/**
 * Each listed agent's CLAUDE SESSION ID by name (`herdr agent list`: `name`, and `agent_session.value`, which is a new id after a restart), or `null`
 * when herdr could not be asked. A name that carries no id is absent from the map: an unknown id is never read as a changed one.
 *
 * @param run the herdr call
 * @param options the session to list
 * @param options.session the herdr session to list
 * @returns each agent's session id, by name, or null when herdr did not answer
 */
export function readAgentSessions(run: (args: string[]) => string = defaultRun, { session = ORG_SESSION }: SessionOption = {}): Map<string, string> | null {
  try {
    return sessionsOfAgents(JSON.parse(run(["--session", session, "agent", "list"]))?.result?.agents);
  } catch {
    return null;
  }
}

/**
 * The session id of each named agent in herdr's listing, or `null` when the agents are not a list.
 *
 * @param agents the `result.agents` of herdr's answer
 */
function sessionsOfAgents(agents: unknown): Map<string, string> | null {
  if (!Array.isArray(agents)) return null;
  return new Map(agents.filter((a) => a?.name && a?.agent_session?.value).map((a) => [String(a.name), String(a.agent_session.value)]));
}

/** The two panes that are always running. A listing that shows neither of them is not a listing of the org. */
const STANDING_PANES = Object.freeze(["ceo", "orchestrator"]);

/**
 * IS THIS LISTING THE WHOLE ORG, as far as a listing can say so: it shows every standing pane. This is the test
 * that separates "herdr gave a complete list and this instance is not in it" from a partial list, which reads
 * EVERY instance as absent -- the standing panes included. A listing missing `ceo` or `orchestrator` is missing
 * things that exist, so what else it lacks is unproven. WHAT IT DOES NOT PROVE: a listing that dropped only some
 * workspaces and happened to keep both panes, which is why one complete listing finding a label absent is never
 * enough on its own: each caller times its own confirmation window.
 *
 * @param agents the listed agents, by label
 */
export function listingIsComplete(agents: { label: string; }[]) {
  return STANDING_PANES.every((pane) => agents.some((a) => a.label === pane));
}

/**
 * THE PERSISTENT SEATS THAT ARE NOT RUNNING: those no workspace in herdr's listing carries the label of. PRESENT MEANS LISTED, IN
 * ANY STATUS (`working`, `blocked`, `unknown`, `idle`), because a second start would be two seats with one name, and a status says
 * what a seat is doing and not whether it exists. A role that is not persistent is never named: it is started for a cause, not for a roster line.
 *
 * `agents` must be a COMPLETE listing: a caller holding `null` or a partial list has no right to call
 * this (a partial list reads every seat as absent), which is why the start step checks {@link listingIsComplete} first.
 *
 * @param seats the persistent roster names
 * @param agents `readAgents`'s answer: the labels decide, the status is carried and ignored
 * @returns the seats that are not listed
 */
export function absentSeats(seats: readonly string[], agents: readonly { label: string; status?: string; }[]): string[] {
  const listed = new Set(agents.map((a) => a.label));
  return seats.filter((seat) => !listed.has(seat));
}

/** herdr 0.9.3's rule for an agent's name: a lowercase letter, then up to 31 lowercase letters, digits, `-` or `_`. */
export const HERDR_AGENT_NAME = /^[a-z][a-z0-9_-]{0,31}$/;

/**
 * THE ONE `agent start` the tick has: an agent of `kind` named `name` in an existing pane, everything after herdr's `--` reaching the agent.
 * A persistent seat's start ({@link startSeat}) and a spawned engineer's ({@link spawnInvocation}) both go through it, so there is one spelling to
 * keep right. It lives here, beside the listing, so a caller outside the tick (ticket mode) starts an agent with the same spelling, in its own `session`.
 *
 * @param name the agent's label, which is named through {@link herdrAgentName}
 * @param kind the agent's kind
 * @param options the existing pane to start it in, what reaches the agent, and the session it is started in
 * @param options.pane the existing pane to start it in
 * @param options.agentTail what reaches the agent, after herdr's `--`
 * @param options.session the herdr session, the org's by default
 */
export function agentStartArgs(name: string, kind: string, options: AgentStartOptions): string[] {
  const { pane, agentTail, session = ORG_SESSION } = options;
  return ["--session", session, "agent", "start", herdrAgentName(name), "--kind", kind, "--pane", pane, "--", ...agentTail];
}

/**
 * THE ONE FUNCTION THAT MAKES A HERDR AGENT NAME (A11-241). A workspace's LABEL is not limited by herdr and stays the full, human name (`reviewer-announcement-emulator-11`); an agent's NAME is limited to
 * {@link HERDR_AGENT_NAME}, and every `herdr agent <verb> <name>` call addresses the agent by it, so every one of them passes the label through here. PURE and deterministic.
 *
 * A name herdr already accepts comes back unchanged, so no running agent changes name. Anything else is lowercased and its other characters made `-` (and prefixed `x-` if it does not start with a letter). If that is
 * still over 32 characters it becomes `<head><tail>-<hash>`: the head of the name (so the `reviewer-` / `worker-` / `t-` prefix a reader sorts by survives), a trailing `-<number>` when it is short enough to keep,
 * and 8 hex characters (32 bits) of SHA-256 of the ORIGINAL name, so two long names that share a prefix and a number still get two agents. The cleaning is `derivedName`'s (A11-259), shared with the reviewer key.
 *
 * @param full the label to name
 */
export function herdrAgentName(full: string): string {
  return derivedName(full, HERDR_AGENT_RULE);
}

/**
 * A new workspace for `label`, and the pane to start an agent in -- or a refusal.
 *
 * MEASURED AGAINST THE LIVE ORG: `herdr --session org workspace create --label X --no-focus`
 * answers with `result.root_pane.pane_id` and `result.workspace.workspace_id`, and `workspace close <id>`
 * answers `{"type":"ok"}`.
 *
 * THE PANE STARTS IN A NAMED DIRECTORY WHEN THE CALLER HAS ONE. Without `--cwd` herdr's default is
 * the PRIMARY checkout, which is the one directory `launchGate` refuses every policy script from -- so a spawned engineer began in the place it was forbidden to work, and its order
 * then named a directory that usually did not exist. The spawner has claimed the row by now (`spawnWorker`), so
 * the worktree exists and the agent's cwd is its unit of work; it never touches the primary and never borrows a
 * peer's tree. A REVIEWER passes its verified checkout, since its whole task is one pull request's tree, prepared before the
 * pane opens. A `cwd` of `undefined` is the old default, kept for a caller that has claimed nothing.
 *
 * `--no-focus` because a tick must not steal the display from whoever is watching it.
 *
 * `--env` IS HOW THE SPAWN DECIDES WHO IT ACTS AS. herdr's server starts the pane's shell, so the
 * ticking process's own environment never reaches it. See {@link spawnEnvironment}.
 *
 * EVERY PANE THE BOARD OPENS HAS A PRIVATE `TMPDIR`. Given `tmpBase`, the pane's directory `<tmpBase>/run-t-<label>` is made here and named in the pane's environment, unless `env` already names one (a ticket's run carries the
 * one `runEnvOf` built, made before this). Reviewers had none, and every acceptance and mutation run of theirs wrote into the shared `/tmp`. A directory that cannot be made opens the pane without a `TMPDIR`, said on stderr.
 *
 * @param run the herdr call, the real one unless a test hands it another
 * @param label the label the new workspace is made for
 * @param options the pane's environment, the directory it starts in, and its options: the session and the private `TMPDIR` base
 * @param options.env the pane's environment, which decides who the spawn acts as
 * @param options.cwd the directory the pane's shell starts in
 * @param options.session the session the pane is opened under, the org's by default
 * @param options.tmpBase the base of the pane's private `TMPDIR`, when given
 */
export function openPane(run: (args: string[]) => string, label: string, options: OpenPaneOptions): { pane: string; workspace: string; } | { refusal: string; } {
  const { env, cwd, session = ORG_SESSION, tmpBase } = options;
  const create = paneCreateArgs({ label, env, cwd, session, tmpBase });
  const answer = createAnswer(run, create);
  if (!answer.ok) return paneRefusal(label, answer.err);
  const opened = openedPane(answer.value, label);
  if (!("refusal" in opened)) return opened;
  return { refusal: `${opened.refusal}${opened.workspace === undefined ? "" : closedNote(run, opened.workspace, { session })}` };
}

/**
 * {@link openPane} without holding the loop: the same call, the same answers, over an async runner.
 *
 * @param run the herdr call, over an async runner
 * @param label the label the new workspace is made for
 * @param options the pane's environment, the directory it starts in, and its options: the session and the private `TMPDIR` base
 * @param options.env the pane's environment, which decides who the spawn acts as
 * @param options.cwd the directory the pane's shell starts in
 * @param options.session the session the pane is opened under, the org's by default
 * @param options.tmpBase the base of the pane's private `TMPDIR`, when given
 */
export async function openPaneAsync(run: (args: string[]) => Promise<string>, label: string, options: OpenPaneOptions): Promise<{ pane: string; workspace: string; } | { refusal: string; cause?: unknown; }> {
  const { env, cwd, session = ORG_SESSION, tmpBase } = options;
  const create = paneCreateArgs({ label, env, cwd, session, tmpBase });
  const answer = await createAnswerAsync(run, create);
  if (!answer.ok) return paneRefusal(label, answer.err);
  const opened = openedPane(answer.value, label);
  if (!("refusal" in opened)) return opened;
  return { refusal: `${opened.refusal}${opened.workspace === undefined ? "" : await closedNoteAsync(run, opened.workspace, { session })}` };
}

/** What `workspace create` answered, parsed, or the failure it was refused with. */
type CreateAnswer = { ok: true, value: unknown } | { ok: false, err: unknown };

/**
 * The parsed answer of the `workspace create` call, or the failure it threw.
 *
 * @param run the herdr call
 * @param create the `workspace create` arguments
 */
function createAnswer(run: (args: string[]) => string, create: string[]): CreateAnswer {
  try {
    return { ok: true, value: JSON.parse(run(create)) };
  } catch (err) {
    return { ok: false, err };
  }
}

/**
 * {@link createAnswer} over an async runner.
 *
 * @param run the herdr call, over an async runner
 * @param create the `workspace create` arguments
 */
async function createAnswerAsync(run: (args: string[]) => Promise<string>, create: string[]): Promise<CreateAnswer> {
  try {
    return { ok: true, value: JSON.parse(await run(create)) };
  } catch (err) {
    return { ok: false, err };
  }
}

/**
 * The `workspace create` call for `label`: the pane's private `TMPDIR` is made here (said on stderr when it cannot be), and named in the pane's environment, as is the switched-off session bus unless `env` names one.
 *
 * @param options the pane to create
 * @param options.label the label the new workspace is made for
 * @param options.env the pane's environment
 * @param options.cwd the directory the pane's shell starts in
 * @param options.session the herdr session
 * @param options.tmpBase the base of the pane's private `TMPDIR`, when given
 */
function paneCreateArgs({ label, env, cwd, session, tmpBase }: { label: string; env: Record<string, string>; cwd: string | undefined; session: string; tmpBase?: string }): string[] {
  const tmp = env[TMPDIR_ENV] === undefined ? privateTmpEnv(tmpBase, label) : { env: {} };
  if (tmp.refusal !== undefined) defaultSay(`${label} was started without a private TMPDIR: ${tmp.refusal}`);
  return ["--session", session, "workspace", "create", "--label", label, "--no-focus",
    ...(cwd === undefined ? [] : ["--cwd", cwd]),
    ...Object.entries({ [SESSION_BUS_ENV]: NO_SESSION_BUS, ...env, ...tmp.env }).flatMap(([key, value]) => ["--env", `${key}=${value}`])];
}

/**
 * The refusal for a `workspace create` herdr would not answer.
 *
 * @param label the label the pane was to be opened for
 * @param err the thrown failure
 */
const paneRefusal = (label: string, err: unknown) => ({ refusal: `herdr could not open a pane for "${label}" (${herdrReason(err)})`, cause: err });

/**
 * What `workspace create` answered: the pane and workspace, or a refusal. A WORKSPACE WITH NO PANE ID IS STILL A WORKSPACE, so the refusal names it (`workspace`) for the caller to close rather than leave behind: an
 * unreadable answer is the one case where the thing to clean up is the thing we cannot describe. PURE.
 *
 * @param created herdr's answer, parsed
 * @param label the label the workspace was made for
 */
function openedPane(created: any, label: string): { pane: string; workspace: string; } | { refusal: string; workspace?: string; } {
  const pane = created?.result?.root_pane?.pane_id;
  const workspace = created?.result?.workspace?.workspace_id;
  if (typeof pane !== "string" || typeof workspace !== "string") {
    return { refusal: `herdr's workspace for "${label}" named no pane`, ...(workspace ? { workspace: String(workspace) } : {}) };
  }
  return { pane, workspace };
}

/**
 * Close a workspace this tick opened, and say so in the same breath as whatever failed.
 *
 * THIS TEARDOWN IS FOR A HALF-STARTED SPAWN; A FINISHED INSTANCE IS ENDED BY `endFinishedSpares`. A
 * workspace whose agent started IS the role's workspace while its row is open -- its label is the role's own
 * name, so `route` finds it and follow-up causes reach it. Only the window between `workspace create` and a
 * successful `agent start` leaves a pane nobody will ever use, and that is what this closes. Once the row
 * that instance claimed has closed (or been released) the tick ends it, on a rule read from `sessions.json`'s
 * `spare` mark.
 *
 * AND LEAVING ONE IS NOT A TIDINESS PROBLEM. A workspace with no agent reports `agent_status: "unknown"`,
 * which `WAKEABLE` excludes and `spawnableRole` refuses -- so an abandoned pane carrying a role's label
 * makes that role permanently unwakeable and unspawnable.
 *
 * NEVER THROWS: it is called from the failure path, and a teardown that can fail the way its caller just
 * did would replace a reported refusal with an unreported one.
 *
 * @param run the herdr call
 * @param workspace the workspace to close
 * @param options the session the workspace is in
 * @param options.session the herdr session, the org's by default
 * @returns a clause to append to the refusal being reported
 */
export function closedNote(run: (args: string[]) => string, workspace: string, { session = ORG_SESSION }: SessionOption = {}): string {
  try {
    run(["--session", session, "workspace", "close", workspace]);
    return closedClause(workspace);
  } catch (err) {
    return notClosedClause(workspace, err);
  }
}

/**
 * {@link closedNote} over an async runner. NEVER REJECTS, for the same reason.
 *
 * @param run the herdr call, over an async runner
 * @param workspace the workspace to close
 * @param options the session the workspace is in
 * @param options.session the herdr session, the org's by default
 */
export async function closedNoteAsync(run: (args: string[]) => Promise<string>, workspace: string, { session = ORG_SESSION }: SessionOption = {}): Promise<string> {
  try {
    await run(["--session", session, "workspace", "close", workspace]);
    return closedClause(workspace);
  } catch (err) {
    return notClosedClause(workspace, err);
  }
}

/**
 * The clause that says the workspace was closed.
 *
 * @param workspace the workspace that was closed
 */
const closedClause = (workspace: string) => ` -- the workspace it opened (${workspace}) was closed`;

/**
 * The clause that says the workspace could not be closed, and what to do about it.
 *
 * @param workspace the workspace that was not closed
 * @param err the thrown failure from closing it
 */
const notClosedClause = (workspace: string, err: unknown) => ` -- AND the workspace it opened (${workspace}) could NOT be closed (${herdrReason(err)}): close `
  + "it by hand, or that role reads `unknown` to every tick and is never woken again";
