/**
 * How the triage sample shares its places out among the causes: one place each first, then the rest in proportion to the wakes of each cause.
 */

/**
 * Plain code-unit order, because `localeCompare` follows the machine's locale and a draw must not.
 * @param a the first text
 * @param b the second text
 */
export const byText = (a: string, b: string) => (a < b ? -1 : (a > b ? 1 : 0));

/**
 * Places per stratum. One each first (so every cause appears), then the rest in proportion to the wakes, WATER-FILLED: a stratum whose proportional share exceeds what it has left is
 * given all it has, and the places it leaves over are re-shared among the others. The last places go by largest remainder, ties by cause name, so the result is a function of the counts.
 * Every cause gets a place: a plain draw would be mostly the causes that fire all day, and a labeller who never meets a rare one cannot say whether a model triaged it. So the label shares are not the population's.
 * @param counts wakes per cause
 * @param size the places to share out
 */
export function allocate(counts: Map<string, number>, size: number): Map<string, number> {
  const wakesOf = (cause: string) => counts.get(cause) ?? 0;
  const quota = new Map([...counts.keys()].map((cause) => [cause, 1]));
  const total = [...counts.values()].reduce((sum, count) => sum + count, 0);
  if (total <= size) return new Map(counts);
  const { open, spare } = settleFullCauses(counts, size);
  for (const cause of counts.keys()) if (!open.includes(cause)) quota.set(cause, wakesOf(cause));
  return shareRemainder({ quota, counts, open, spare });
}

/**
 * Gives every cause whose wakes past the first fit in their share all of them; returns the causes still `open` and the places left to share among them.
 * @param counts wakes per cause
 * @param size the places to share out
 */
function settleFullCauses(counts: Map<string, number>, size: number): { open: string[]; spare: number; } {
  const wakesOf = (cause: string) => counts.get(cause) ?? 0;
  let open = [...counts.keys()];
  let spare = size - counts.size;
  for (let full = causesWithinShare(open, spare, wakesOf); full.length > 0; full = causesWithinShare(open, spare, wakesOf)) {
    spare -= full.reduce((sum, cause) => sum + wakesOf(cause) - 1, 0);
    open = open.filter((cause) => !full.includes(cause));
  }
  return { open, spare };
}

/** The `open` causes whose every wake past the first fits in their proportional part of `spare`, by `wakesOf` each. */
function causesWithinShare(open: string[], spare: number, wakesOf: (cause: string) => number): string[] {
  const weight = open.reduce((sum, cause) => sum + wakesOf(cause), 0);
  return open.filter((cause) => (wakesOf(cause) - 1) <= (spare * wakesOf(cause)) / weight);
}

/**
 * The last step of `allocate`: floor each open stratum's proportional share, then hand the leftover places to the largest remainders.
 * @param options the quota so far, the wakes per cause, the open causes and the places left to share
 * @param options.quota the places each cause has so far
 * @param options.counts the wakes per cause
 * @param options.open the causes still open to more places
 * @param options.spare the places left to share out
 */
function shareRemainder({ quota, counts, open, spare }: { quota: Map<string, number>; counts: Map<string, number>; open: string[]; spare: number; }) {
  const wakesOf = (cause: string) => counts.get(cause) ?? 0;
  const placed = (cause: string) => quota.get(cause) ?? 0;
  const weight = open.reduce((sum, cause) => sum + wakesOf(cause), 0);
  const shares = open.map((cause) => ({ cause, ideal: (spare * wakesOf(cause)) / weight }));
  for (const { cause, ideal } of shares) quota.set(cause, placed(cause) + Math.floor(ideal));
  const left = spare - shares.reduce((sum, { ideal }) => sum + Math.floor(ideal), 0);
  const byRemainder = shares.toSorted((a, b) => (b.ideal - Math.floor(b.ideal)) - (a.ideal - Math.floor(a.ideal)) || byText(a.cause, b.cause));
  for (const { cause } of byRemainder.slice(0, left)) quota.set(cause, placed(cause) + 1);
  return quota;
}
