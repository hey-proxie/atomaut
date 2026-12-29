/**
 * The `worker:state` command: reads its arguments, resolves the rows they name, writes the declaration and reports it. The project's and the host's reads are imported inside the functions that make them.
 */
import { rows } from "../plugins/rows.ts";
import { githubTicketAdapter } from "../ticket-port/github-adapter.ts";
import { applyBlocked } from "./blocked-application.ts";
import type { BlockedDeclarationOutcome, CloseReadingArguments, ExitCode, LabelBlockedArguments, ResolvedBlock, ResolvedDoneReading } from "./command.types.ts";
import { declaredOutput, failureLine, refusedOutcome } from "./command-output.ts";
import { WORKER_STATE_DIR, writeDeclaration } from "./declaration-store.ts";
import { parseDeclaration, splitArguments, USAGE } from "./declare-parse.ts";
import type { Declaration, Gh, Refusal } from "./index.types.ts";
import { closingComment, ghRowLook, resolveBlockedRow, resolveDone } from "./row-resolution.ts";

/**
 * The command. Exit 0 declared; 1 REFUSED by name (nothing written); 2 could not ask (no session, GitHub refused the label: the declaration is
 * written FIRST for `waiting-*`/`done`, and for `blocked` only after the label stood, so a `blocked` the row does not carry is never on disk). The one
 * exception is a repeat a manager has already ruled on: no label stands by design, and the declaration is written as the worker's state.
 * The code host's runner is asked for when a call is made, not here: a declaration that reads nothing of GitHub must not need the code host to load.
 * Its stderr stays in the failure's message, because the runner does not echo it.
 * @param argv the arguments after the command name
 * @param environment the process environment, read for the workspace id
 * @param now the epoch milliseconds the declaration is stamped with
 */
export async function main(argv: string[] = process.argv.slice(2), environment: NodeJS.ProcessEnv = process.env, now: number = Date.now()): Promise<number> {
  const { words, flags, unknown } = splitArguments(argv);
  if (unknown.length > 0) return refuseUnknownFlags(unknown);
  const session: string | null = flags.session ?? (await workspaceSession(environment));
  const parsed = parseDeclaration(words, { session, now, to: flags.to, on: flags.on, met: flags.met });
  if ("refused" in parsed) return refuseParsed(parsed.refused);
  return declareCommand(parsed.declaration);
}

async function workspaceSession(environment: NodeJS.ProcessEnv): Promise<string | null> {
  const { defaultRun } = await import("../sessions/prompt-session-program.ts");
  const { resolveSender } = await import("../prompt-session/sender-identity.ts");
  return resolveSender(defaultRun, environment.HERDR_WORKSPACE_ID);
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
  const directory = `${stateEntryPath("")}/${WORKER_STATE_DIR}`;
  if (declaration.state === "done" && declaration.met !== undefined) return doneDeclaration(declaration, directory, gh);
  const outcome = declaration.state === "blocked" ? await blockedDeclaration(declaration, gh) : { lines: [], written: declaration };
  if ("exit" in outcome) return outcome.exit;
  const path = writeDeclaration(directory, outcome.written);
  process.stdout.write(declaredOutput({ declaration, written: outcome.written, lines: outcome.lines, path }));
  return 0;
}

/**
 * The code host's runner for the declarations that read GitHub: asked for when a call is made, so a declaration that reads nothing needs no host.
 * @param commandArguments the gh words to run
 */
const gh: Gh = (commandArguments) => rows().runnerWith({ echo: false })(commandArguments);

/**
 * A row closed on a reading: the row is closed with the reading as its comment, and the declaration is written only after that close has landed. A declaration of a complete reading excuses the holder (`declarationReading`), so writing it first would excuse a worker whose row a failed close left open; a reading that does not cover every item is refused before either, so it closes nothing.
 * @param declaration the `done` declaration with its reading
 * @param directory the worker-state directory
 * @param gh the code host's runner
 */
async function doneDeclaration(declaration: Declaration, directory: string, gh: Gh): Promise<number> {
  const reading = await resolveDoneReading(declaration, gh);
  if ("exit" in reading) return reading.exit;
  const resolved = reading.resolved;
  const repository = resolved.declaration.repo as string;
  const exit = await closeReadingRow({ declaration, resolved, repository, gh });
  if (exit !== null) return exit;
  const path = writeDeclaration(directory, resolved.declaration);
  process.stdout.write(`DECLARED ${declaration.session}: done ${repository}#${declaration.row}\nCLOSED ${repository}#${declaration.row}: the reading is recorded and the row is closed\nwrote ${path}\n`);
  return 0;
}

async function resolveDoneReading(declaration: Declaration, gh: Gh): Promise<ResolvedDoneReading> {
  const { homeProjectDeclaration } = await import("../project/project-config.ts");
  const { SESSION_PREFIX } = await import("../project/project-vocabulary.ts");
  const { doneWhenItems } = await import("../engineer-route/route-row-reading.ts");
  const resolved = resolveDone(declaration, { trackers: homeProjectDeclaration().tracker, look: ghRowLook(gh), sessionLabel: `${SESSION_PREFIX}${declaration.session}`, doneWhenOf: doneWhenItems });
  if ("refused" in resolved) return { exit: refusedOutcome(resolved.refused) };
  return { resolved };
}

async function closeReadingRow({ declaration, resolved, repository, gh }: CloseReadingArguments): Promise<number | null> {
  const { closeRowWithComment } = await import("../ticket-port/close-row.ts");
  try {
    closeRowWithComment({ row: Number(declaration.row), repo: repository, comment: closingComment(declaration.session, resolved.items, resolved.declaration.met ?? []), run: gh });
    return null;
  } catch (error) {
    process.stderr.write(`NOT CLOSED: #${declaration.row} of ${repository} could not be closed (${failureLine(error)}). No declaration is written, so the row is still open and the worker is not released: run it again.\n`);
    return 2;
  }
}

async function blockedDeclaration(declaration: Declaration, gh: Gh): Promise<BlockedDeclarationOutcome> {
  const blocked = await resolveBlocked(declaration, gh);
  if ("exit" in blocked) return blocked;
  return labelBlockedReading({ declaration, blocked, gh });
}
/**
 * The label the blocked reading applies: `applyBlocked` writes the answer label and the reason's ruling, and its
 * answer is the declaration it returns. The catch reports the label's failure and exits 2: nothing was written.
 *
 * @param args the declaration being declared blocked, the reading it resolved to, and the code host to label with
 * @param args.declaration the declaration being declared blocked
 * @param args.blocked the resolved reading and the answer prefix
 * @param args.gh the code host's runner
 * @returns the applied lines and the declaration they leave, or the exit
 */
function labelBlockedReading({ declaration, blocked, gh }: LabelBlockedArguments): BlockedDeclarationOutcome {
  const written = blocked.resolved.declaration;
  try {
    const applied = applyBlocked(written, { gh, tracker: written.repo as string, answerPrefix: blocked.answerPrefix, writer: githubTicketAdapter({ run: gh, scope: written.repo as string }), comments: blocked.resolved.comments });
    return { lines: applied.lines, written: applied.declaration };
  } catch (error) {
    process.stderr.write(`NOT DECLARED: could not label #${declaration.row} of ${written.repo} (${failureLine(error)}). Nothing was written.\n`);
    return { exit: 2 };
  }
}

async function resolveBlocked(declaration: Declaration, gh: Gh): Promise<ResolvedBlock | ExitCode> {
  const { homeProjectDeclaration } = await import("../project/project-config.ts");
  const { ANSWER_PREFIX, SESSION_PREFIX } = await import("../project/project-vocabulary.ts");
  const resolved = resolveBlockedRow(declaration, { trackers: homeProjectDeclaration().tracker, look: ghRowLook(gh), sessionLabel: `${SESSION_PREFIX}${declaration.session}` });
  if ("refused" in resolved) return { exit: refusedOutcome(resolved.refused) };
  return { resolved, answerPrefix: ANSWER_PREFIX };
}
