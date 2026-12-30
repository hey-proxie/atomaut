/** A new herdr workspace and the pane to start an agent in, with the pane's environment and private folders. */
import { utimes } from "node:fs/promises";

import type { HerdrRun, HerdrRunAsync } from "../agents/herdr-agents.types.ts";
import { NO_SESSION_BUS, SESSION_BUS_ENV } from "../lib/processes/session-bus.ts";
import { privateTemporaryEnvironment, runTemporaryDirectory, TMPDIR_ENV } from "../test-host/session-temporary.ts";
import { NODE_OPTIONS_ENV } from "../ticket-mode/memory-folder/environment.ts";
import { closedNote, closedNoteAsync } from "./close-workspace.ts";
import { herdrReason } from "./herdr-refusals.ts";
import type { CreateAnswer, NamedWorkspaceRefusal, OpenedPane, OpenPaneOptions, PaneCreateOptions, PaneRefusal, PaneRefusalCaused, WorkspaceCreated } from "./open-pane.types.ts";
import { ORG_SESSION } from "./org-session.ts";
import { defaultSay } from "./stderr-line.ts";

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
 * one `runEnvironmentOf` built, made before this). Reviewers had none, and every acceptance and mutation run of theirs wrote into the shared `/tmp`. A directory that cannot be made opens the pane without a `TMPDIR`, said on stderr.
 *
 * @param run the herdr call, the real one unless a test hands it another
 * @param label the label the new workspace is made for
 * @param options the pane's environment, the directory it starts in, and its options: the session and the private `TMPDIR` base
 * @param options.env the pane's environment, which decides who the spawn acts as
 * @param options.cwd the directory the pane's shell starts in
 * @param options.session the session the pane is opened under, the org's by default
 * @param options.tmpBase the base of the pane's private `TMPDIR`, when given
 */
export function openPane(run: HerdrRun, label: string, options: OpenPaneOptions): OpenedPane | PaneRefusal {
  const { env, cwd, session = ORG_SESSION, tmpBase, memory } = options;
  const create = paneCreateArguments({ label, env, cwd, session, tmpBase, ...(memory !== undefined && { memory }) });
  const answer = createAnswer(run, create);
  if (!answer.ok) return paneRefusal(label, answer.err);
  const opened = openedPane(answer.value, label);
  if (!("refusal" in opened)) return opened;
  return { refusal: `${opened.refusal}${opened.workspace === undefined ? "" : closedNote(run, opened.workspace, { session })}` };
}

/**
 * {@link openPane} without holding the loop: the same call, the same answers, over an async runner. It also makes the folders of a session started again young before the call (HEY-513).
 *
 * @param run the herdr call, over an async runner
 * @param label the label the new workspace is made for
 * @param options the pane's environment, the directory it starts in, and its options: the session and the private `TMPDIR` base
 * @param options.env the pane's environment, which decides who the spawn acts as
 * @param options.cwd the directory the pane's shell starts in
 * @param options.session the session the pane is opened under, the org's by default
 * @param options.tmpBase the base of the pane's private `TMPDIR`, when given
 */
export async function openPaneAsync(run: HerdrRunAsync, label: string, options: OpenPaneOptions): Promise<OpenedPane | PaneRefusalCaused> {
  const { env, cwd, session = ORG_SESSION, tmpBase, memory } = options;
  const create = paneCreateArguments({ label, env, cwd, session, tmpBase, ...(memory !== undefined && { memory }) });
  if (tmpBase !== undefined) await makeSessionFoldersYoung(label, memory === undefined ? [tmpBase] : [tmpBase, memory.base]);
  const answer = await createAnswerAsync(run, create);
  if (!answer.ok) return paneRefusal(label, answer.err);
  const opened = openedPane(answer.value, label);
  if (!("refusal" in opened)) return opened;
  return { refusal: `${opened.refusal}${opened.workspace === undefined ? "" : await closedNoteAsync(run, opened.workspace, { session })}` };
}

/**
 * A session started again under its `label` is given the folder it had under each of `bases`, as old as its last write. The board's sweep may have listed herdr before this workspace was there, and leaves only a young folder (HEY-513).
 */
async function makeSessionFoldersYoung(label: string, bases: readonly string[]): Promise<void> {
  const now = new Date();
  await Promise.all(bases.map((base) => touchIfThere(runTemporaryDirectory(base, label), now)));
}

/** Set the times of `directory` to `at`. One that could not be made was said when the pane's arguments were built. */
async function touchIfThere(directory: string, at: Date): Promise<void> {
  try {
    await utimes(directory, at, at);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") defaultSay(`${directory} could not be touched: ${(error as Error).message.split("\n", 1)[0]}`);
  }
}

/**
 * The parsed answer of the `workspace create` call, or the failure it threw.
 *
 * @param run the herdr call
 * @param create the `workspace create` arguments
 */
function createAnswer(run: HerdrRun, create: string[]): CreateAnswer {
  try {
    return { ok: true, value: JSON.parse(run(create)) };
  } catch (error) {
    return { ok: false, err: error };
  }
}

/**
 * {@link createAnswer} over an async runner.
 *
 * @param run the herdr call, over an async runner
 * @param create the `workspace create` arguments
 */
async function createAnswerAsync(run: HerdrRunAsync, create: string[]): Promise<CreateAnswer> {
  try {
    return { ok: true, value: JSON.parse(await run(create)) };
  } catch (error) {
    return { ok: false, err: error };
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
 * @param options.memory the memory folders' place, for a pane that gets a memory folder (HEY-487)
 */
function paneCreateArguments({ label, env, cwd, session, tmpBase, memory }: PaneCreateOptions): string[] {
  const given = memory === undefined ? undefined : { place: memory, nodeOptions: env[NODE_OPTIONS_ENV] ?? process.env[NODE_OPTIONS_ENV] };
  const temporary = env[TMPDIR_ENV] === undefined ? privateTemporaryEnvironment(tmpBase, label, given) : { env: {} };
  if (temporary.refusal !== undefined) defaultSay(`${label} was started without a private TMPDIR: ${temporary.refusal}`);
  if (temporary.memoryRefusal !== undefined) defaultSay(`${label} was started without a memory folder: ${temporary.memoryRefusal}`);
  return ["--session", session, "workspace", "create", "--label", label, "--no-focus",
    ...(cwd === undefined ? [] : ["--cwd", cwd]),
    ...Object.entries({ [SESSION_BUS_ENV]: NO_SESSION_BUS, ...env, ...temporary.env }).flatMap(([key, value]) => ["--env", `${key}=${value}`])];
}

/**
 * The refusal for a `workspace create` herdr would not answer.
 *
 * @param label the label the pane was to be opened for
 * @param error the thrown failure
 */
const paneRefusal = (label: string, error: unknown) => ({ refusal: `herdr could not open a pane for "${label}" (${herdrReason(error)})`, cause: error });

const isWorkspaceCreated = (answer: unknown): answer is WorkspaceCreated => typeof answer === "object" && answer !== null;

/**
 * What `workspace create` answered: the pane and workspace, or a refusal. A WORKSPACE WITH NO PANE ID IS STILL A WORKSPACE, so the refusal names it (`workspace`) for the caller to close rather than leave behind: an
 * unreadable answer is the one case where the thing to clean up is the thing we cannot describe. PURE.
 *
 * @param created herdr's answer, parsed
 * @param label the label the workspace was made for
 */
function openedPane(created: unknown, label: string): OpenedPane | NamedWorkspaceRefusal {
  const result = isWorkspaceCreated(created) ? created.result : undefined;
  const pane = result?.root_pane?.pane_id;
  const workspace = result?.workspace?.workspace_id;
  if (typeof pane !== "string" || typeof workspace !== "string") {
    const left = workspace ? { workspace: String(workspace) } : {};
    return { refusal: `herdr's workspace for "${label}" named no pane`, ...left };
  }
  return { pane, workspace };
}
