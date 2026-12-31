// @ts-check
import type { NamingPull } from "../../plugins/contracts/code-host/pull-reads.types.ts";
import { DEFAULT_KEYWORDS } from "../../plugins/contracts/tracker-records.ts";
import type { Keywords } from "../../plugins/contracts/tracker-records.types.ts";
import { earlierPullsOf } from "../board-view/steps/plan-steps.ts";
import { pullsOf } from "../board-view/view-types-and-filters.ts";
import type { OpenedPull } from "../brief-text/brief-ticket-text.types.ts";
import { lostLine } from "../outside-calls/outage-lines.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { log, messageOf } from "../pool/pool-state.ts";
import type { Entry, PullRequest } from "../queue/queue-entries-and-outcomes.ts";
import { searchedRepositoriesOf, warmOrigins } from "../reviewer-port/reviewer-port/clone-repositories.ts";
import { declarationOf } from "../ticket-source/ticket-references.ts";
import { referencesIn } from "../ticket-source/ticket-references/reference-lines.ts";
import type { Candidate } from "./opened-pulls.types.ts";
import { readFeedbackOf } from "./read-feedback.ts";

/**
 * Whether `body` has a `Closes` or `Refs` line that names `key`: the pull request is the ticket's, not a mention of it. PURE.
 * Only the lines a worker's `pr:open` writes count.
 * @param body the pull request's body text
 * @param key the ticket key
 * @param keywords the keywords the source reads references with
 */
const doesReferenceTicket = (body: string, key: string, keywords: Keywords): boolean =>
  referencesIn(body, keywords).some(({ names }) => names.some((name) => name.toLowerCase() === key.toLowerCase()));

const keywordsOf = ({ source }: PoolContext): Keywords => source.keywords ?? DEFAULT_KEYWORDS;

/**
 * Every pull request `entry`'s ticket has that the brief of a work run should name: the host's list (narrowed to the ticket's) and the board's own record, each once, by address. An open one is read for its head and
 * its failing checks, and every one for what its body declares of the ticket. A pull request of a merged plan step is left out: the brief lists the steps already. It reads the host and writes nothing.
 * A failed read of the host must not fail the brief, which only gains from it.
 * @param context the pool context, with the code host and the settings
 * @param entry the queued run whose ticket's pull requests are read
 */
export async function openedPullsOf(context: PoolContext, entry: Entry): Promise<readonly OpenedPull[]> {
  const key = entry.ticket.key;
  try {
    return await readOpened(context, entry);
  } catch (error) {
    log(lostLine(`${key}: the pull requests its ticket has could not be read: ${messageOf(error).split("\n", 1)[0]}`));
    return [];
  }
}

/**
 * {@link openedPullsOf}, over the reads of the code host, which may throw.
 * @param context the pool context, with the code host and the settings
 * @param entry the queued run whose ticket's pull requests are read
 */
async function readOpened(context: PoolContext, entry: Entry): Promise<readonly OpenedPull[]> {
  const { codeHost } = context;
  const key = entry.ticket.key;
  const keywords = keywordsOf(context);
  const candidates = candidatesOf(entry, await ticketPullsOf(context, key));
  const self = context.ownLogin.value ?? (candidates.some(({ state }) => state === "open") ? await context.ownLogin.readOnce(codeHost) : null);
  return Promise.all(candidates.map(async ({ url, repo, state, body }): Promise<OpenedPull> => {
    const read = state === "open" && self !== null ? await readFeedbackOf(context, url, self) : null;
    const text = read?.body ?? body ?? "";
    return { url, repo, state: read?.state ?? state, head: read?.head ?? null, failing: read?.failing ?? [], declared: declarationOf(text, key, keywords) };
  }));
}

/**
 * The host's list and the entry's own record, each pull request once, by address. The pull requests of the plan steps already merged, and of the earlier runs this one continues, are left out: the brief lists them itself.
 * @param entry the queued run whose own record is read
 * @param listed the pull requests the code host lists for the ticket
 */
function candidatesOf(entry: Entry, listed: readonly NamingPull[]): Candidate[] {
  const earlier = earlierPullsOf(entry);
  const fromHost = listed.filter(({ url }) => !earlier.has(url)).map(({ url, repo, state, body }): Candidate => ({ url, repo, state, body }));
  const seen = new Set([...earlier, ...fromHost.map(({ url }) => url)]);
  const recorded = pullsOf(entry).filter(({ url }) => !seen.has(url)).map(({ url, repo }): Candidate => {
    const state = entry.pullStates?.[url];
    return { url, repo, state: state === "merged" || state === "closed" ? state : "open", body: null };
  });
  return [...fromHost, ...recorded];
}

/**
 * The pull requests of the repositories the board reviews that are `key`'s, in any state, as the code host lists them. None when the host cannot be asked, and the reason is said in the log: the board must not
 * stop a start or a Respond for it. A run queued again may find its own record emptied by a crash, so the host is asked instead.
 * @param context the pool context, with the code host and the settings
 * @param key the ticket key whose pull requests are listed
 */
export async function ticketPullsOf(context: PoolContext, key: string): Promise<readonly NamingPull[]> {
  return namingPullsOf(context, key);
}

async function namingPullsOf(context: PoolContext, key: string): Promise<readonly NamingPull[]> {
  return await readNamingPulls(context, key) ?? [];
}

/** {@link ticketPullsOf} of the pool `context` and ticket `key`, telling a host that could not be asked (null, said in the log) from one that lists none. */
async function readNamingPulls(context: PoolContext, key: string): Promise<readonly NamingPull[] | null> {
  try {
    return await listNamingPulls(context, key);
  } catch (error) {
    log(lostLine(`${key}: the pull requests that name it could not be listed: ${messageOf(error).split("\n", 1)[0]}`));
    return null;
  }
}

async function listNamingPulls(context: PoolContext, key: string): Promise<readonly NamingPull[] | null> {
  const { codeHost, settings } = context;
  if (codeHost.pullsNaming === undefined) return [];
  const found = await codeHost.pullsNaming(key, searchedRepositoriesOf(settings.clones, await warmOrigins(settings.clones, context.deps.originRun)));
  if (found === null) {
    log(`${key}: the pull requests that name it could not be listed, so none is told to its worker or answered by Respond`);
    return null;
  }
  return found.filter(({ body }) => doesReferenceTicket(body, key, keywordsOf(context)));
}

/**
 * The open pull requests the code host holds for `entry`'s ticket that its own record does not, as the review round Respond queues takes them. Respond is refused for "no pull request open" when the record
 * holds none, so this is what it answers by instead. A pull request the record holds, whatever state the record has it in, is the record's to judge, and is not found again.
 * @param context the pool context, with the code host and the settings
 * @param entry the queued run whose record is compared with the host's list
 */
export async function openPullsFound(context: PoolContext, entry: Entry): Promise<PullRequest[]> {
  return await openPullsRead(context, entry) ?? [];
}

/**
 * {@link openPullsFound}, answering null when the host could not be asked, for a caller that must not read that as none.
 * @param context the pool context, with the code host and the settings
 * @param entry the queued run whose record is compared with the host's list
 */
export async function openPullsRead(context: PoolContext, entry: Entry): Promise<PullRequest[] | null> {
  const recorded = new Set(pullsOf(entry).map(({ url }) => url));
  const listed = await readNamingPulls(context, entry.ticket.key);
  return listed === null ? null : listed.filter(({ url, state }) => state === "open" && !recorded.has(url)).map(({ repo, url }) => ({ repo, url }));
}
