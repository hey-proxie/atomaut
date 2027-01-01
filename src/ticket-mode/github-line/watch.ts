// @ts-check
/**
 * The watch on the line for GitHub's jobs (HEY-690): on the board's minute upkeep, each organisation that owns one of the host's clones is read every {@link READ_EVERY_MS}, its hold is judged, and the state file is written.
 */
import { attemptAsync } from "../../lib/attempt.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { log } from "../pool/pool-state.ts";
import { currentRepositoryOf } from "../repo-holds/repository-owner.ts";
import { warmOrigins } from "../reviewer-port/reviewer-port/clone-repositories.ts";
import type { GithubLine, OrganisationLine, Watching } from "./line.types.ts";
import { heldLine, refreshLine } from "./live.ts";
import { afterReading, judged, writeGithubLine } from "./state.ts";
import { githubLines } from "./words.ts";

/** How often an organisation is asked about: the threshold is minutes long, and each asking costs calls. */
export const READ_EVERY_MS = 5 * 60_000;

/** The watches under way, so a slow one is not started a second time beside itself. */
const watching = new WeakSet<PoolContext>();

/**
 * Read what is due and judge every hold. A code host without `readJobLine` changes nothing.
 * @param context the pool whose clones, code host and state directory are used
 */
export async function watchGithubLine(context: PoolContext): Promise<void> {
  const isIdle = context.codeHost.readJobLine !== undefined && !watching.has(context);
  if (isIdle) await watchAlone(context);
}

/** {@link watch} on `context`, marked as under way until it ends. */
async function watchAlone(context: PoolContext): Promise<void> {
  const underWay = watching.add(context);
  try {
    await watch(context);
  } finally {
    underWay.delete(context);
  }
}

/** One watch over the organisations of `context`: what it finds is held for the gate, and written when it changed. */
async function watch(context: PoolContext): Promise<void> {
  await refreshLine(context);
  const held = heldLine(context);
  const line = await watched(context, held.line, held.settings?.minutes ?? 0);
  const isChanged = JSON.stringify(line) !== JSON.stringify(held.line);
  held.line = line;
  if (isChanged && Object.keys(line.organisations).length > 0) await writeGithubLine(context.settings.stateDir, line);
}

/** The line of `context` as it is after `before`, with each hold judged by the threshold `minutes`. */
async function watched(context: PoolContext, before: GithubLine | undefined, minutes: number): Promise<GithubLine> {
  const repositories = await repositoriesOfClones(context, before);
  const names = new Set(Object.values(repositories).map((slug) => slug.split("/", 1)[0]));
  const organisations: Record<string, OrganisationLine> = {};
  for (const name of names) organisations[name] = await watchedOrganisation(context, name, { repositories, minutes, kept: before?.organisations[name] });
  return { organisations, repositories, minutes };
}

/** The organisation `name` as it is now: read through `context` when due, its hold judged by the threshold `minutes`, from what was `kept` and the clones' `repositories`, and a change of it said. */
async function watchedOrganisation(context: PoolContext, name: string, { repositories, minutes, kept }: Watching): Promise<OrganisationLine> {
  const next = judged(await readWhenDue(context, name, kept), minutes);
  sayChange(name, kept, { organisations: { [name]: next }, repositories, minutes });
  return next;
}

/** The lower-cased `owner/name` of each clone of a board, by its key, with its `clones`, `store` and `deps`: as its origin names it now, else as `before` had it. */
async function repositoriesOfClones({ settings: { clones }, store, deps }: PoolContext, before: GithubLine | undefined): Promise<Record<string, string>> {
  const origins = await warmOrigins(clones, deps.originRun);
  const ownership = { queue: store.get(), clones, origins };
  return Object.fromEntries(Object.keys(clones).flatMap((key) => {
    const slug = currentRepositoryOf(key, ownership)?.toLowerCase() ?? before?.repositories[key];
    return slug === undefined ? [] : [[key, slug] as const];
  }));
}

/** `kept`, or what a new reading of `organisation` through `context` makes of it once one is due. */
async function readWhenDue(context: PoolContext, organisation: string, kept: OrganisationLine | undefined): Promise<OrganisationLine> {
  const now = context.now();
  if (kept !== undefined && now - kept.attemptedAt < READ_EVERY_MS) return kept;
  const read = await attemptAsync(async () => (await context.codeHost.readJobLine?.(organisation)) ?? null);
  return afterReading(kept, read.ok ? read.value : null, now);
}

/** Say once that the hold of `name` began or ended, by `before` and `after`, with the figures, and once that readings began to fail. */
function sayChange(name: string, before: OrganisationLine | undefined, after: GithubLine): void {
  const next = after.organisations[name];
  const [line] = githubLines(after);
  if ((before?.isHolding === true) !== (next.isHolding === true)) log(`${next.isHolding === true ? "new tickets are held" : "new tickets are no longer held"}: ${line}`);
  if (next.isUnread === true && before?.isUnread !== true) log(`the line for GitHub's jobs could not be read: ${line}`);
}
