// @ts-check
/**
 * A review claim that waits, as the sweeps of open pull requests see it (HEY-337). A claim just written is read back for a few seconds, and a sweep does not stand for them: it goes on with its other pull
 * requests, and waits for the look it left before it ends. This also says when a head whose claim could not be made is tried again.
 *
 * @module
 */

/** How often the sweep of open pull requests looks again. A test holds it equal to the server's `FEEDBACK_MS`. */
export const REVIEW_SWEEP_MS = 180_000;

const MINUTE_MS = 60_000;

/** What the log adds to a refused claim of a head the next sweep starts again. */
export const NEXT_TRY_WORDS = `; the next review sweep tries again, within ${REVIEW_SWEEP_MS / MINUTE_MS} minutes`;

/** One pull request whose claim sweeps listen for: `waiting` resolves once `say` is called, and `sweeps` is how many listen. */
type Heard = { readonly waiting: Promise<void>; readonly say: () => void; sweeps: number };

/** The pull requests sweeps listen for, by pool. */
const HEARD = new WeakMap<object, Map<string, Heard>>();

/** What the start of a reviewer for `url` calls when its claim begins to wait, or undefined when no sweep of `pool` is looking at it. */
export const claimWaitsHeardBy = (pool: object, url: string): (() => void) | undefined => HEARD.get(pool)?.get(url)?.say;

/** What a look came to, held as a value so that one left behind is handled from the start. */
type Ended = Readonly<{ failed: false }> | Readonly<{ failed: true; error: unknown }>;

/** Takes one look of a sweep, at `url`: resolves when the look ends, or as soon as the claim of its reviewer begins to wait. */
export type TakeLook = (url: string, look: () => Promise<void>) => Promise<void>;

/**
 * Runs a sweep of `pool`, whose looks are each made through `take`, and settles only once every look it left behind has ended.
 * @param pool the pool sweeping
 * @param sweep the sweep itself
 * @throws what a look or the sweep threw; a look left behind is reported after the others have ended
 */
export async function goingOnWhileClaimsWait(pool: object, sweep: (take: TakeLook) => Promise<void>): Promise<void> {
  const left: Promise<Ended>[] = [];
  await thenWaitFor(left, () => sweep(takeLookOf(pool, left)));
  (await Promise.all(left)).forEach(throwFailure);
}

/** Runs `sweep`, and waits for the looks it left in `left` whether it returned or threw. */
async function thenWaitFor(left: readonly Promise<Ended>[], sweep: () => Promise<void>): Promise<void> {
  try {
    await sweep();
  } finally {
    await Promise.all(left);
  }
}

/** The `take` of one sweep of `pool`, which puts the looks it leaves behind in `left`. */
const takeLookOf = (pool: object, left: Promise<Ended>[]): TakeLook => async (url, look) => {
  const { waiting } = listen(pool, url);
  const ended = endOf(look).finally(() => unlisten(pool, url));
  const first = await Promise.race([ended, waiting]);
  if (first === undefined) left.push(ended);
  else throwFailure(first);
};

function listen(pool: object, url: string): Heard {
  const urls = HEARD.get(pool) ?? new Map<string, Heard>();
  HEARD.set(pool, urls);
  const heard = urls.get(url) ?? newHeard();
  urls.set(url, heard);
  heard.sweeps += 1;
  return heard;
}

function newHeard(): Heard {
  let say = (): void => {};
  const waiting = new Promise<void>((resolve) => { say = () => resolve(); });
  return { waiting, say, sweeps: 0 };
}

function unlisten(pool: object, url: string): void {
  const urls = HEARD.get(pool);
  const heard = urls?.get(url);
  if (heard === undefined) return;
  heard.sweeps -= 1;
  if (heard.sweeps === 0) urls?.delete(url);
}

async function endOf(look: () => Promise<void>): Promise<Ended> {
  try {
    await look();
    return { failed: false };
  } catch (error) {
    return { failed: true, error };
  }
}

function throwFailure(ended: Ended): void {
  if (ended.failed) throw ended.error;
}
