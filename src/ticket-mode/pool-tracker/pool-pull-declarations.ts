// @ts-check
import { DEFAULT_KEYWORDS } from "../ticket-source/source.ts";
import type { Keywords } from "../ticket-source/source.ts";
import { declarationOf } from "../ticket-source/ticket-references.ts";
import { partOfStepOf } from "../board-view/plan-steps.ts";
import { declarationsDue, declare, mergedPullSet, mergedPullUrls, recordDeclared, runPullUrls } from "../queue/queue-declarations.ts";
import { pullLabel } from "../board-view/pull-label.ts";
import type { Entry } from "../queue/queue-entries-and-outcomes.ts";
import { log, messageOf, update } from "../pool/pool-state.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import type { ReadDeclaration } from "../queue/queue-declarations.types.ts";
import type { MergedBody, BodyRequest } from "./pool-pull-declarations.types.ts";
import type { PassReader } from "../pool-ticket-text/pool-ticket-text.types.ts";

/**
 * Read the bodies of the merged pull requests of each finished run whose bodies are not yet read, and record what they declare, once per run. Run on every sweep after the pull requests' states are
 * read and before anything acts on a merge, so the same sweep acts on what the pull request said. A body the code host cannot read (null, or a refusal) records nothing: the run is asked again on the next
 * sweep, and a run whose outcome has `partial` is not acted on until then (`awaitingDeclaration`). A code host that cannot read a merged pull request at all records `none`, so the outcome stands.
 * The merged pull request's own body decides whether its ticket is complete, since the outcome's `partial` can be wrong.
 * @param context the pool's context: its code host, its source and its store
 */
export async function readPullDeclarations(context: PoolContext): Promise<void> {
  const keywords = context.source.keywords ?? DEFAULT_KEYWORDS;
  for (const entry of declarationsDue(context.store.get())) {
    await recordDeclarationOf(context, entry, keywords);
  }
}

async function recordDeclarationOf(context: PoolContext, entry: Entry, keywords: Keywords): Promise<void> {
  const { codeHost, store } = context;
  const key = entry.ticket.key;
  const read = codeHost.readMergedFindings === undefined ? [] : await readBodies(entry, codeHost.readMergedFindings.bind(codeHost));
  if (read === null) return;
  const declared = declare(read.map(({ url, body }): ReadDeclaration => ({ url, declaration: declarationOf(body, key, keywords), partOf: partOfStepOf(body) })), runPullUrls(entry).length, mergedPullSet(entry));
  update(context, (queue) => recordDeclared(queue, key, { declared, closing: keywords.closing }));
  const overruled = store.get().entries.find((candidate) => candidate.ticket.key === key)?.partialOverruled;
  if (overruled !== undefined) log(`${key}: ${overruled.urls.map(pullLabel).join(", ")} said ${overruled.pull}, but its outcome said ${overruled.outcome === null ? "nothing remains" : `Partial: ${overruled.outcome}`}; the board followed the pull request`);
}

/**
 * The body of each merged pull request of `entry`, or null when any could not be read, which is asked again on the next sweep.
 * @param entry the finished run whose merged pull requests are read
 * @param readFindings reads the findings of a merged pull request by its web address, or null when it cannot
 */
async function readBodies(entry: Entry, readFindings: PassReader): Promise<MergedBody[] | null> {
  const read: MergedBody[] = [];
  for (const url of mergedPullUrls(entry)) {
    if (!(await isBodyRead({ entry, url, readFindings, read }))) return null;
  }
  return read;
}

/**
 * Read the body of one merged pull request into `read`. Returns false when it could not be read, which is said and asked again at the next refresh.
 * @param request the run, the pull request's address, its reader and the bodies read so far
 * @param request.entry the finished run
 * @param request.url the merged pull request's address
 * @param request.readFindings reads the findings of the pull request
 * @param request.read the bodies read so far, which the body is added to
 */
async function isBodyRead({ entry, url, readFindings, read }: BodyRequest): Promise<boolean> {
  try {
    return isBodyKept(await bodyOfFindings(url, readFindings), read);
  } catch (error) {
    log(`${entry.ticket.key}: what ${url} declared could not be read, and is asked again at the next refresh: ${messageOf(error)}`);
    return false;
  }
}

/**
 * Add `body` to `read` when it was read. Returns whether it was.
 * @param body the body read, or null when the pull request has none to read
 * @param read the bodies read so far
 */
function isBodyKept(body: MergedBody | null, read: MergedBody[]): boolean {
  if (body === null) return false;
  read.push(body);
  return true;
}

async function bodyOfFindings(url: string, readFindings: PassReader): Promise<MergedBody | null> {
  const found = await readFindings(url);
  if (found === null) return null;
  return { url, body: found.body };
}
