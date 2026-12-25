// @ts-check
import { type Keywords, type Ticket } from "../ticket-mode/ticket-source/source.ts";
import { ticketReadOf } from "../ticket-mode/ticket-source/ticket-read.ts";
import { firstPrompt, briefText, protectedPaths, workerFlags, workerSettings, type ParentTicket } from "../ticket-mode/worker-files/worker-files.ts";
import { briefLessons } from "../ticket-mode/retro/lessons-brief.ts";
import type { RepositoryLessons } from "../ticket-mode/retro/lessons-brief.types.ts";
import { reposWithLessons } from "../ticket-mode/retro/lessons-store.ts";
import { type Tokens, tokensOf } from "../trace/tokens.ts";
import { STAND_INS } from "./sandbox.ts";
import { withoutKeys } from "../lib/without-keys.ts";
import { attempt } from "../lib/attempt.ts";

/**
 * The switches of the host file that reach the eval's worker: the ones `HostBrief` carries into its brief or settings. `--key` may name only these (`key.ts`), since a switch the
 * eval does not hand on would run a whole set and change nothing. A feature that ships off adds its key here when it carries it into `HostBrief`.
 */
export const EVAL_SWITCHES: readonly string[] = ["tickets.drafts", "tickets.localReview", "tickets.lessons"];

/**
 * What the host says about how its workers behave, read from its host file. `localReview` is `tickets.localReview`: the brief asks for a review of the local diff before the pull
 * request opens. `lessons` are the lessons its briefs carry (`hostLessons`): every repository's while `tickets.lessons` is on,
 * none while it is off.
 */
export type HostBrief = Readonly<{ notes?: string; plugins: readonly string[]; drafts: boolean; prReview: string | null; localReview: boolean; lessons: readonly RepositoryLessons[]; keywords: Keywords; binDir: string }>;

/**
 * The lessons the host's briefs carry: while `on` (`tickets.lessons`), the lessons file of every repository in `stateDir`, read as the board's own `lessonsFor` reads them; none while
 * off, whatever the files hold. A file, or the folder, that cannot be read is said through `log` and left out: an eval is never stopped for want of its lessons, as a board's run is not.
 * @param options what is read, and where a problem is said
 * @param options.on whether the host's lessons are carried (`tickets.lessons`)
 * @param options.stateDir the board's state directory, which holds the lessons of every repository
 * @param options.log says a lesson file or folder that cannot be read
 */
export function hostLessons({ on, stateDir, log }: Readonly<{ on: boolean; stateDir: string; log: (line: string) => void }>): RepositoryLessons[] {
  if (!on) return [];
  const lessons = attempt(() => briefLessons({ stateDir, repos: reposWithLessons(stateDir), log }));
  if (lessons.ok) return lessons.value;
  log(`no lessons are carried: their folder cannot be listed: ${(lessons.error as Error).message}`);
  return [];
}

/** Where the eval's worker works: its folder (the cwd), the ticket's directory (brief and attachments), the clones by name and the stand-ins' directory. */
export type Place = Readonly<{ folder: string; ticketDir: string; clones: Readonly<Record<string, string>>; standIns: string }>;

/**
 * The worker's brief, as the board would write it for `ticket` today, pointing at the eval's clone and stand-ins. PURE but for `now`.
 * The brief is written by `briefText` itself and never copied, so a change to the brief is the change that gets measured. Only the worktree and pull-request commands,
 * the connectors, the design tools and the screenshots differ, so that nothing leaves the machine.
 * The ticket's comments and the board's run state are left out: read after the merge, the comments name the merged pull request, which is the answer.
 * @param options what the brief is written from
 * @param options.ticket the ticket the brief is for
 * @param options.attachments the ticket's attachment files
 * @param options.parent the parent ticket, or null
 * @param options.place where the eval's worker works
 * @param options.host what the host says about how its workers behave
 * @param options.repo the repository the ticket is in
 * @param options.now the time the ticket is read at, in milliseconds
 */
export function evalBrief({ ticket, attachments, parent, place, host, repo, now }: {
  ticket: Ticket; attachments: readonly string[]; parent: ParentTicket | null; place: Place; host: HostBrief; repo: string; now: number;
}): string {
  return briefText({
    ticket, folder: place.folder, ticketDir: place.ticketDir, attachments, parent, clones: place.clones, repo,
    worktreeCommand: `${place.standIns}/${STAND_INS.worktree}`, prOpenCommand: `${place.standIns}/${STAND_INS.prOpen}`,
    ...(host.localReview ? { localReviewCommand: `${place.standIns}/${STAND_INS.reviewLocal}` } : {}),
    ...(host.notes === undefined ? {} : { notes: host.notes }), connectors: [], drafts: host.drafts, designTools: false, capture: false, prReview: host.prReview, keywords: host.keywords,
    read: ticketReadOf(ticket, now), lessons: host.lessons.filter((found) => found.repo === repo),
  });
}

/**
 * The folder's `.claude/settings.local.json`: a worker's settings, with no hooks, and the host's own `gh` and `atomaut` denied by their paths. PURE.
 * The hooks are left out, since the ticket hook reads and writes the board's run state, which an eval has none of. The host's `gh` and `atomaut` are denied by their paths, as a real worker's are.
 * @param options what the settings are for
 * @param options.model the model the worker runs on
 * @param options.place where the eval's worker works
 * @param options.host what the host says about how its workers behave
 */
export function evalSettings({ model, place, host }: { model: string; place: Place; host: HostBrief }): Record<string, unknown> {
  const settings = withoutKeys(workerSettings({ model, ticketDir: place.ticketDir, readDirs: Object.values(place.clones), hook: { node: "node", bin: "none" }, plugins: host.plugins }), "hooks");
  const permissions = settings.permissions as Record<string, unknown>;
  return { ...settings, permissions: { ...permissions, deny: protectedPaths(host.binDir).map((path) => `Bash(${path}:*)`) } };
}

/**
 * The `claude` command line: the first prompt, headless (`-p`) with its result as JSON, no MCP server, and then the board's own worker flags, which end with the one list flag
 * (`workerFlags` says why it is last). PURE.
 * @param options the worker's name, model, effort and ticket directory
 * @param options.name the worker's name
 * @param options.model the model the worker runs on
 * @param options.effort the effort the worker runs at
 * @param options.ticketDir the ticket's directory, which holds the brief and attachments
 */
export function workerArgs({ name, model, effort, ticketDir }: { name: string; model: string; effort: string; ticketDir: string }): string[] {
  return [firstPrompt(ticketDir), "-p", "--output-format", "json", "--strict-mcp-config", ...workerFlags({ name, model, effort, addDirs: [ticketDir] })];
}

const sum = (tokens: Tokens): number => tokens.input + tokens.output + tokens.cacheRead + tokens.cacheWrite5m + tokens.cacheWrite1h;

/**
 * The tokens a headless run spent, from its JSON result: every model's (`modelUsage`, which counts subagents and a second model too), else the main thread's `usage`, read the
 * way the trace store reads it (`tokensOf`). `null` when the output is not a result, so a run whose tokens are unknown never reads as 0. PURE.
 * @param stdout the run's output
 */
export function tokensOfResult(stdout: string): number | null {
  const result = resultOf(stdout) as { modelUsage?: Record<string, Record<string, number>>; usage?: unknown } | null;
  if (result === null) return null;
  const models = Object.values(result.modelUsage ?? {});
  if (models.length > 0) return models.reduce((total, used) => total + (used.inputTokens ?? 0) + (used.outputTokens ?? 0) + (used.cacheReadInputTokens ?? 0) + (used.cacheCreationInputTokens ?? 0), 0);
  return result.usage === undefined ? null : sum(tokensOf(result.usage));
}

/**
 * A headless run's JSON result, its last line of output parsed, or null when that is not a JSON object. PURE.
 * @param stdout the run's output
 */
export function resultOf(stdout: string): Record<string, unknown> | null {
  try {
    const result: unknown = JSON.parse(stdout.trim().split("\n").pop() ?? "");
    return result !== null && typeof result === "object" ? (result as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}
