/**
 * The `worker:state` command: reads its arguments, resolves the rows they name, writes the declaration and reports it. The project's and the host's reads are imported inside the functions that make them.
 */
import { rows } from "../plugins/rows.ts";
import { githubTicketAdapter } from "../ticket-port/github-adapter.ts";
import { applyBlocked } from "./blocked-application.ts";
import { WORKER_STATE_DIR, writeDeclaration } from "./declaration-store.ts";
import type { Declaration, Gh, Refusal, RowComment } from "./declaration-shapes.ts";
import { declaredOutput, failureLine, refusedOutcome } from "./command-output.ts";
import { closingComment, ghRowLook, resolveBlockedRow, resolveDone } from "./row-resolution.ts";
import { USAGE, parseDeclaration, splitArgs } from "./declare-parse.ts";

/**
 * The command. Exit 0 declared; 1 REFUSED by name (nothing written); 2 could not ask (no session, GitHub refused the label: the declaration is
 * written FIRST for `waiting-*`/`done`, and for `blocked` only after the label stood, so a `blocked` the row does not carry is never on disk). The one
 * exception is a repeat a manager has already ruled on: no label stands by design, and the declaration is written as the worker's state.
 * The code host's runner is asked for when a call is made, not here: a declaration that reads nothing of GitHub must not need the code host to load.
 * Its stderr stays in the failure's message, because the runner does not echo it.
 * @param argv the arguments after the command name
 * @param env the process environment, read for the workspace id
 * @param now the epoch milliseconds the declaration is stamped with
 */
export async function main(argv: string[] = process.argv.slice(2), env: NodeJS.ProcessEnv = process.env, now: number = Date.now()): Promise<number> {
  const { words, flags, unknown } = splitArgs(argv);
  if (unknown.length > 0) return refuseUnknownFlags(unknown);
  const session: string | null = flags.session ?? (await workspaceSession(env));
  const parsed = parseDeclaration(words, { session, now, to: flags.to ?? null, on: flags.on ?? null, met: flags.met ?? null });
  if ("refused" in parsed) return refuseParsed(parsed.refused);
  return declareCommand(parsed.declaration);
}

async function workspaceSession(env: NodeJS.ProcessEnv): Promise<string | null> {
  const { resolveSender, defaultRun } = await import("../sessions/prompt-session.ts");
  return resolveSender(defaultRun, env.HERDR_WORKSPACE_ID);
}

function refuseUnknownFlags(unknown: string[]): number {
  process.stderr.write(`REFUSED unknown-flag: ${unknown.join(" ")}\n${USAGE}\n`);
  return 1;
}

function refuseParsed(refused: Refusal): number {
  process.stderr.write(`REFUSED ${refused.refused}: ${refused.why}\n`);
  return 1;
}

async function declareCommand(declaration: Declaration): Promise<number> {
  const { stateEntryPath } = await import("../host/host-config.ts");
  const dir = `${stateEntryPath("")}/${WORKER_STATE_DIR}`;
  const gh: Gh = (args) => rows().runnerWith({ echo: false })(args);
  if (declaration.state === "done" && declaration.met !== undefined) return doneDeclaration(declaration, dir, gh);
  const outcome = declaration.state === "blocked" ? await blockedDeclaration(declaration, gh) : { lines: [], written: declaration };
  if ("exit" in outcome) return outcome.exit;
  const path = writeDeclaration(dir, outcome.written);
  process.stdout.write(declaredOutput({ declaration, written: outcome.written, lines: outcome.lines, path }));
  return 0;
}

/**
 * A row closed on a reading: the row is closed with the reading as its comment, and the declaration is written only after that close has landed. A declaration of a complete reading excuses the holder (`declarationReading`), so writing it first would excuse a worker whose row a failed close left open; a reading that does not cover every item is refused before either, so it closes nothing.
 * @param declaration the `done` declaration with its reading
 * @param dir the worker-state directory
 * @param gh the code host's runner
 */
async function doneDeclaration(declaration: Declaration, dir: string, gh: Gh): Promise<number> {
  const reading = await resolveDoneReading(declaration, gh);
  if ("exit" in reading) return reading.exit;
  const resolved = reading.resolved;
  const repo = resolved.declaration.repo as string;
  const exit = await closeReadingRow({ declaration, resolved, repo, gh });
  if (exit !== null) return exit;
  const path = writeDeclaration(dir, resolved.declaration);
  process.stdout.write(`DECLARED ${declaration.session}: done ${repo}#${declaration.row}\nCLOSED ${repo}#${declaration.row}: the reading is recorded and the row is closed\nwrote ${path}\n`);
  return 0;
}

async function resolveDoneReading(declaration: Declaration, gh: Gh): Promise<{ resolved: { declaration: Declaration; items: string[]; }; } | { exit: number; }> {
  const { homeProjectDeclaration } = await import("../project/project-config.ts");
  const { SESSION_PREFIX } = await import("../project/project-vocabulary.ts");
  const { doneWhenItems } = await import("../routes/engineer-route.ts");
  const resolved = resolveDone(declaration, { trackers: homeProjectDeclaration().tracker, look: ghRowLook(gh), sessionLabel: `${SESSION_PREFIX}${declaration.session}`, doneWhenOf: doneWhenItems });
  if ("refused" in resolved) return { exit: refusedOutcome(resolved.refused) };
  return { resolved };
}

async function closeReadingRow({ declaration, resolved, repo, gh }: { declaration: Declaration; resolved: { declaration: Declaration; items: string[]; }; repo: string; gh: Gh; }): Promise<number | null> {
  const { closeRowWithComment } = await import("../ticket-port/close-row.ts");
  try {
    closeRowWithComment({ row: Number(declaration.row), repo, comment: closingComment(declaration.session, resolved.items, resolved.declaration.met ?? []), run: gh });
    return null;
  } catch (err: any) {
    process.stderr.write(`NOT CLOSED: #${declaration.row} of ${repo} could not be closed (${failureLine(err)}). No declaration is written, so the row is still open and the worker is not released: run it again.\n`);
    return 2;
  }
}

async function blockedDeclaration(declaration: Declaration, gh: Gh): Promise<{ exit: number; } | { lines: string[]; written: Declaration; }> {
  const blocked = await resolveBlocked(declaration, gh);
  if ("exit" in blocked) return blocked;
  return labelBlockedReading({ declaration, blocked, gh });
}
/**
 * The label the blocked reading applies: `applyBlocked` writes the answer label and the reason's ruling, and its
 * answer is the declaration it returns. The catch reports the label's failure and exits 2: nothing was written.
 *
 * @param declaration the declaration being declared blocked, the reading it resolved to, and the code host to label with
 * @param declaration.declaration the declaration being declared blocked
 * @param declaration.blocked `blocked` -- the resolved reading and the answer prefix
 * @param declaration.blocked.resolved the resolution the reading made
 * @param declaration.blocked.resolved.declaration the declaration the reading resolved to
 * @param declaration.blocked.resolved.comments the held row's comments, read with its state
 * @param declaration.blocked.answerPrefix the answer label's prefix
 * @param declaration.gh `gh` -- the code host's runner
 * @returns the applied lines and the declaration they leave, or the exit
 */
function labelBlockedReading({ declaration, blocked, gh }: { declaration: Declaration; blocked: { resolved: { declaration: Declaration; comments: RowComment[]; }; answerPrefix: string; }; gh: Gh; }): { exit: number; } | { lines: string[]; written: Declaration; } {
  const written = blocked.resolved.declaration;
  try {
    const applied = applyBlocked(written, { gh, tracker: written.repo as string, answerPrefix: blocked.answerPrefix, writer: githubTicketAdapter({ run: gh, scope: written.repo as string }), comments: blocked.resolved.comments });
    return { lines: applied.lines, written: applied.declaration };
  } catch (err: any) {
    process.stderr.write(`NOT DECLARED: could not label #${declaration.row} of ${written.repo} (${failureLine(err)}). Nothing was written.\n`);
    return { exit: 2 };
  }
}

async function resolveBlocked(declaration: Declaration, gh: Gh): Promise<{ resolved: { declaration: Declaration; comments: RowComment[]; }; answerPrefix: string; } | { exit: number; }> {
  const { homeProjectDeclaration } = await import("../project/project-config.ts");
  const { ANSWER_PREFIX, SESSION_PREFIX } = await import("../project/project-vocabulary.ts");
  const resolved = resolveBlockedRow(declaration, { trackers: homeProjectDeclaration().tracker, look: ghRowLook(gh), sessionLabel: `${SESSION_PREFIX}${declaration.session}` });
  if ("refused" in resolved) return { exit: refusedOutcome(resolved.refused) };
  return { resolved, answerPrefix: ANSWER_PREFIX };
}
