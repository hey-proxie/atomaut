// @ts-check
import { queueWriter } from "../queue-store/queue.ts";
import { MAX_WRITER_RUNS, type WriterForm } from "../queue/queue-entries-and-outcomes.ts";
import { isTicketWriter } from "../queue/writer-modes.ts";
import { WRITER_REQUEST_CHARS } from "../run-filing/writer-limits.ts";
import { placementOf } from "../run-filing/writer-placement.ts";
import { firstLine, sayOnce, type SweepContext } from "./context.ts";
import { type Entry, reaskOf, type Refused } from "./filed.ts";
import { quotableWithin } from "./ticket-request.ts";

/** The new-ticket places a person keeps: the sweep takes no more than the rest, so "New ticket" is never refused for the sweep's requests. */
export const PLACES_KEPT_FOR_PEOPLE = 1;

/**
 * What one request is: the key it is recorded under, the repository it concerns and the text the writer is given, which is written once the team it is filed in is known (A11-267) and is given the epic that team was read
 * from. A null repository is the tool's own, for a defect of the tool: the sweep puts `tickets.toolRepository` in its place, and asks for nothing while that is unset (HEY-8).
 */
export type TicketRequest = Readonly<{ key: string; repository: string | null; request: (team: string, epic: string) => string | Promise<string> }>;

/** Where this sweep's requests are filed: the team of the epic `tickets.dependencyEpic`, and that epic's key. */
export type Filing = Readonly<{ team: string; epic: string }>;

/**
 * The form of a request: the repository's clone when the host has one, else none and the writer places the ticket.
 * @param repository the repository the request concerns, as `owner/repo`
 * @param deps the sweep's dependencies that find a repository's clone
 * @param deps.clones the clones the host has, by name
 * @param deps.cloneKeyOf the clone key of a repository, when the host names one
 */
const formOf = (repository: string, { clones, cloneKeyOf }: Pick<SweepContext["deps"], "clones" | "cloneKeyOf">): WriterForm => {
  const name = repository.split("/")[1] ?? "";
  const key = cloneKeyOf?.(repository) ?? (Object.hasOwn(clones, name) ? name : undefined);
  return key === undefined ? {} : { repo: key };
};

/** The longest refusal quoted: room for every key of a run that made `MAX_CREATED` (`writer-limits.ts`) tickets, so none is cut from "the tickets named above". */
export const MAX_REFUSAL_CHARS = 1000;

/**
 * Ask the writer for one ticket, filed in the `team` the sweep read from the `epic` (A11-267). The request's `key` is recorded `requested` first in the state of `ctx`, then the run that `request` words is queued in the clone of
 * `repository`, and a run the queue refuses (the writer is off or its three places are taken) takes the record back. Answers false when nothing more can be asked this sweep. A request the board could not queue the ticket of
 * is asked again with the refusal's words (A11-498). The text is made before the queue is read: it may read logs from the code host (a red group's failing jobs), and the run joins the queue as it is then.
 * @param ctx the sweep's context: its dependencies, state and memory
 * @param given the request to ask for
 * @param given.key the key the request is recorded under
 * @param given.repository the repository the request concerns
 * @param given.request the function that words the request for a team and an epic
 * @param filing where the ticket is filed
 * @param filing.team the team of the epic the sweep read
 * @param filing.epic the epic whose key the sweep read
 */
export async function requestTicket(ctx: SweepContext, { key, repository, request }: TicketRequest & { repository: string }, { team, epic }: Filing): Promise<boolean> {
  const writer = ctx.deps.writer();
  if (writer === null) {
    sayOnce(ctx, "dependency updates: this machine names no tickets.writer, so no dependency ticket is asked for");
    return false;
  }
  if (!roomForRequest(ctx)) return false;
  const asked = markRequested(ctx, { key, repository });
  if (!(await queueOrRestore(ctx, asked, { request, team, epic, writer }))) return false;
  announceAsked(ctx, key, asked.id);
  return true;
}

function announceAsked(ctx: SweepContext, key: string, id: string): void {
  ctx.deps.log(`dependency updates: asked the ticket writer for ${key} (run ${id})`);
  ctx.deps.wake();
}

function roomForRequest(ctx: SweepContext): boolean {
  const unfinished = (ctx.deps.store.get().writers ?? []).filter((run) => isTicketWriter(run) && run.phase !== "finished").length;
  if (unfinished < MAX_WRITER_RUNS - PLACES_KEPT_FOR_PEOPLE) return true;
  sayOnce(ctx, `dependency updates: ${unfinished} new-ticket requests are unfinished, so the sweep leaves the last place for a person and asks again when one ends`);
  return false;
}

/** What a request recorded as requested holds, to queue it or take the record back. */
type Asked = Readonly<{ key: string; id: string; before: Entry | undefined; reask: Refused; form: WriterForm }>;

/** What a request is asked of the writer with: the function that words it, the team and epic it is filed in, and the writer's model and effort. */
type Asking = Readonly<{ request: TicketRequest["request"]; team: string; epic: string; writer: Readonly<{ model: string; effort: string }> }>;

function markRequested(ctx: SweepContext, { key, repository }: Readonly<{ key: string; repository: string }>): Asked {
  const { deps, state, commit, memory } = ctx;
  const before = state.tickets[key];
  const id = `wdep-${deps.now().toString(36)}-${memory.sequence++}`;
  const reask = reaskOf(before);
  state.tickets[key] = { state: "requested", writerRun: id, at: deps.now(), attempts: before?.state === "failed" ? before.attempts : 0, ...reask };
  commit();
  return { key, id, before, reask, form: formOf(repository, deps) };
}

async function queueOrRestore(ctx: SweepContext, asked: Asked, ask: Asking): Promise<boolean> {
  try {
    await queueWithRefusal(ctx, asked, ask);
    return true;
  } catch (err) {
    restoreTicket(ctx, asked, err);
    return false;
  }
}

async function queueWithRefusal(ctx: SweepContext, asked: Asked, { request, team, epic, writer }: Asking): Promise<void> {
  const text = withRefusal(await request(team, epic), asked.reask.refusal);
  ctx.deps.store.set(queueWriter(ctx.deps.store.get(), { id: asked.id, request: text, mode: "quick", placement: placementOf(asked.form), form: asked.form, team, model: writer.model, effort: writer.effort }, ctx.deps.now()));
}

function restoreTicket(ctx: SweepContext, asked: Asked, err: unknown): void {
  const { state, commit, deps } = ctx;
  if (asked.before === undefined) delete state.tickets[asked.key];
  else state.tickets[asked.key] = asked.before;
  commit();
  deps.log(`dependency updates: ${asked.key} was not asked for (${firstLine(err)}), so the next sweep asks again`);
}

/**
 * The request's text, followed by the refusal of the last one, quoted as data, when there was one (A11-498). The refusal is the board's own line (ticket keys, a count, the queue's or the run's error line), still passed through
 * {@link quotableWithin}. The request is cut, not the section, so the whole stays within {@link WRITER_REQUEST_CHARS}. PURE.
 * @param text the request's text
 * @param refusal the refusal of the last request, or undefined when there was none
 */
export function withRefusal(text: string, refusal: string | undefined): string {
  if (refusal === undefined) return text;
  const section = `

## The last request was refused

The board asked for this ticket before, and could not queue what came back:

> ${quotableWithin(refusal, MAX_REFUSAL_CHARS)}

File exactly one ticket this request can be queued with. The tickets named above already exist: relate the new one to them, and do not file them again.
`;
  const room = WRITER_REQUEST_CHARS - section.length;
  const body = text.length <= room ? text : `${text.slice(0, room - 40)}\n\n(the request was cut short)`;
  return `${body.trimEnd()}${section}`;
}
