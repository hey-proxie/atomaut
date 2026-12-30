/**
 * The faults a run tries, when there are more than the most it may (HEY-575): each file with a fault gets one, and what is left is shared by the changed lines of each. The same faults and lines give the same
 * choice, in whatever order they come: nothing is random and no clock is read. PURE.
 */
import type { Fault } from "../index.types.ts";
import type { Chosen, Claim, FilePart, Limit } from "./chosen-faults.types.ts";

/** The faults of `faults` that a run tries, in the order they are in: at most `most` of them, each file's part following its `changedLines`, or its number of faults where those are null. */
export function chosenOf(faults: readonly Fault[], { most, changedLines }: Limit): Chosen {
  if (faults.length <= most) return { faults };
  const parts = partsOf(faults, changedLines);
  const shares = parts.length > most ? oneForEachOfTheHeaviest(parts, most) : sharesOf(parts, most);
  const picked = new Set(parts.flatMap((part) => pickedFrom(part.faults, shares.get(part.file) ?? 0)));
  const notChosen = faults.filter((fault) => !picked.has(fault));
  const choice = { total: faults.length, files: parts.length, filesLeft: Math.max(0, parts.length - most), isByLines: changedLines !== null, notChosen };
  return { faults: faults.filter((fault) => picked.has(fault)), choice };
}

/** The names `a` and `b` in the order of their code units, which no locale changes. */
const byName = (a: string, b: string): number => Number(a > b) - Number(a < b);

/** Each file of `faults`, by name, with its faults down the file and the weight `changedLines` gives it. The sorts by weight keep this order, so a tie goes by name. */
function partsOf(faults: readonly Fault[], changedLines: Limit["changedLines"]): FilePart[] {
  const files = Map.groupBy(faults, ({ file }) => file);
  return [...files].toSorted(([a], [b]) => byName(a, b)).map(([file, own]) => ({
    file,
    faults: own.toSorted((a, b) => a.start - b.start || a.end - b.end || byName(a.text, b.text)),
    weight: changedLines?.get(file) ?? own.length,
  }));
}

const oneForEachOfTheHeaviest = (parts: readonly FilePart[], most: number): Map<string, number> =>
  new Map(parts.toSorted((a, b) => b.weight - a.weight).slice(0, most).map(({ file }) => [file, 1]));

/** One fault for each of `parts`, and the rest of `most` shared by their weight. */
function sharesOf(parts: readonly FilePart[], most: number): Map<string, number> {
  const spare = sharedOut(parts.map(({ file, faults, weight }) => ({ file, weight, room: faults.length - 1 })), most - parts.length);
  return new Map(parts.map(({ file }) => [file, 1 + (spare.get(file) ?? 0)]));
}

/** `left` shared among `claims` by weight, none over its room: what one cannot use goes to the others by the same rule. */
function sharedOut(claims: readonly Claim[], left: number): Map<string, number> {
  const weights = claims.reduce((sum, { weight }) => sum + weight, 0);
  const full = claims.filter(({ weight, room }) => left * weight >= room * weights);
  if (full.length === 0) return byLargestRemainder(claims, left, weights);
  const others = claims.filter((claim) => !full.includes(claim));
  const taken = full.reduce((sum, { room }) => sum + room, 0);
  return new Map([...full.map(({ file, room }) => [file, room] as const), ...sharedOut(others, left - taken)]);
}

/** Each of `claims` its whole part of `left`, and one more to those with the largest remainders until none is left. `weights` is the sum of their weights. */
function byLargestRemainder(claims: readonly Claim[], left: number, weights: number): Map<string, number> {
  const whole = new Map(claims.map(({ file, weight }) => [file, Math.floor((left * weight) / weights)]));
  const over = left - whole.values().reduce((sum, part) => sum + part, 0);
  const remainderOf = ({ weight }: Claim): number => (left * weight) % weights;
  const first = claims.toSorted((a, b) => remainderOf(b) - remainderOf(a)).slice(0, over);
  for (const { file } of first) whole.set(file, (whole.get(file) ?? 0) + 1);
  return whole;
}

/** `count` of `faults`, those of one file: those of what the code does before those of its literals and list members, and of one kind at even steps down the file. */
function pickedFrom(faults: readonly Fault[], count: number): Fault[] {
  const behaviour = faults.filter((fault) => fault.isData !== true);
  const data = faults.filter((fault) => fault.isData === true);
  const first = Math.min(count, behaviour.length);
  return [...evenly(behaviour, first), ...evenly(data, count - first)];
}

/** `count` of `items`, each from the middle of one of `count` equal stretches. */
const evenly = <Item>(items: readonly Item[], count: number): Item[] =>
  Array.from({ length: count }, (_, at) => items[Math.floor(((2 * at + 1) * items.length) / (2 * count))]);
