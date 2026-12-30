import { attempt } from "../lib/attempt.ts";
import { present } from "../lib/present.ts";
import { describeError } from "./ledger/ledger.ts";
import type { NoteSite, Parsed, Placeholder, PlaceholderFailure, PlaceholderReads, Readers, ReadSite, ReadTally, ThingOutcome } from "./placeholders.types.ts";
import { VOCABULARY } from "./placeholders/vocabulary.ts";

/** Stands in for a placeholder while the free text around it is judged. NUL cannot be typed into a chat message and never matches a word or a digit. */
export const MASK = "\0";
/**
 * A field may be hyphenated (`workers-up`) or dotted (`last-tick.age`). An id is greedy, so with one the field is still the last dotted segment.
 */
const GRAMMAR = /^([a-z]+(?:-[a-z]+)*)(?::(.+))?\.([a-z]+(?:[-.][a-z]+)*)$/;

/**
 * Splits `text` into the words and the placeholders in them. `masked` is `text` with each placeholder replaced by `MASK`; `problems` is every
 * placeholder that is not in the vocabulary, and a stray brace.
 */
export function parsePlaceholders(text: string): Parsed {
  const written = /\{\{([^{}]*)\}\}/g;
  const parsed: Omit<Parsed, "masked"> = { segments: [], placeholders: [], problems: [] };
  const cursor = addPlaceholdersIn(parsed, text, written);
  parsed.segments.push(text.slice(cursor));
  const masked = text.replaceAll(written, () => MASK);
  if (/\{\{|\}\}/.test(masked)) parsed.problems.push({ placeholder: null, reason: "a '{{' or '}}' that does not open or close a placeholder" });
  return { ...parsed, masked };
}

function addPlaceholdersIn(parsed: Omit<Parsed, "masked">, text: string, written: RegExp): number {
  let cursor = 0;
  for (const found of text.matchAll(written)) {
    addPlaceholder(parsed, text.slice(cursor, found.index), found);
    cursor = found.index + found[0].length;
  }
  return cursor;
}

/** Adds to `parsed` the words `between` and then the placeholder `found`, or the problem with it. */
function addPlaceholder(parsed: Omit<Parsed, "masked">, between: string, found: RegExpExecArray): void {
  parsed.segments.push(between);
  const read = attempt(() => parseOne(found[0], found[1]));
  if (!read.ok) {
    parsed.problems.push({ placeholder: found[0], reason: (read.error as Error).message });
    return;
  }
  parsed.placeholders.push(read.value);
  parsed.segments.push(read.value);
}

/**
 * `raw` is `{{...}}` as written; `inner` is what is between the braces. @throws {TypeError}
 * `unchecked` names a placeholder that is valid and reads nothing: it renders as `[pr:2881.state]` and claims nothing about it. A refusal is built from it, so the refusal passes the same checker that refused the original, and its argument must itself be a placeholder, not words, so it cannot smuggle a claim.
 */
function parseOne(raw: string, inner: string): Placeholder {
  const match = /^unchecked:(.+)$/.exec(inner);
  if (match === null) return parseSpec(raw, inner);
  const named = parseSpec(raw, match[1]);
  return { ...named, fixed: `[${match[1]}]` };
}

/**
 * `spec` is `kind[:id].field`. @throws {TypeError} when `spec` is not in the vocabulary
 * @param raw the placeholder as written, for the error
 * @param spec the text between the braces
 */
function parseSpec(raw: string, spec: string): Placeholder {
  const match = GRAMMAR.exec(spec);
  if (match === null) throw new TypeError(`${raw}: not of the form {{kind:id.field}} or {{kind.field}}`);
  const [, kind, id = null, field] = match;
  const entry = Object.hasOwn(VOCABULARY, kind) ? VOCABULARY[kind] : undefined;
  if (entry === undefined) throw new TypeError(`${raw}: "${kind}" is not a kind of fact (the kinds: ${Object.keys(VOCABULARY).join(", ")}, unchecked)`);
  const isIdRefused = (entry.id === null) !== (id === null) || (entry.id !== null && !entry.id.test(String(id)));
  if (isIdRefused) throw new TypeError(`${raw}: "${kind}" ${entry.id === null ? "takes no id" : "needs an id of the right shape"}`);
  if (!entry.fields.includes(field)) throw new TypeError(`${raw}: "${kind}" has no field "${field}" (its fields: ${entry.fields.join(", ")})`);
  return { raw, kind, id, field };
}

/**
 * The words with each placeholder replaced by what was read.
 * @param segments the words and the placeholders, in order
 * @param values what was read for each placeholder's raw text
 */
export function renderSegments(segments: (string | Placeholder)[], values: Map<string, string>): string {
  return segments.map((segment) => (typeof segment === "string" ? segment : String(values.get(segment.raw)))).join("");
}

/**
 * Reads every thing the placeholders name, ONCE each, in parallel, and renders each placeholder's field. EVERY failure is collected: the caller is told
 * all of what could not be checked, not just the first. `at` is when the reads finished.
 * @param placeholders the placeholders the text has, as parsed
 * @param options what the reads are made with
 * @param options.readers the reads, one per kind
 * @param options.now the clock, read once the reads finish
 */
export async function readPlaceholders(placeholders: Placeholder[], { readers, now }: ReadSite): Promise<PlaceholderReads> {
  const reads = placeholders.filter((placeholder) => placeholder.fixed === undefined);
  const things = [...new Set(reads.map((placeholder) => `${placeholder.kind}:${placeholder.id ?? ""}`))];
  const settled: Map<string, ThingOutcome> = new Map(await Promise.all(things.map(async (thing) => [thing, await readThing(thing, readers)] as [string, ThingOutcome])));
  const at = now();
  const values: Map<string, string> = new Map(placeholders.filter((placeholder) => placeholder.fixed !== undefined).map((placeholder) => [placeholder.raw, String(placeholder.fixed)]));
  const failures: PlaceholderFailure[] = [];
  noteReads(reads, settled, { values, failures, at });
  return { values, failures, at };
}

function noteReads(reads: Placeholder[], settled: Map<string, Awaited<ReturnType<typeof readThing>>>, tally: ReadTally): void {
  for (const placeholder of reads) {
    const outcome = present(settled.get(`${placeholder.kind}:${placeholder.id ?? ""}`), "what was read for a placeholder");
    notePlaceholderValue({ placeholder, outcome, ...tally });
  }
}

function notePlaceholderValue({ placeholder, outcome, values, failures, at }: NoteSite): void {
  try {
    if ("error" in outcome) throw outcome.error;
    values.set(placeholder.raw, outcome.render(placeholder.field, at));
  } catch (error) {
    if (failures.every((failure) => failure.placeholder !== placeholder.raw)) failures.push({ placeholder: placeholder.raw, reason: describeError(error) });
  }
}

/**
 * `thing` is `kind:id`. Returns the read, or why it failed: never a throw.
 * @param thing the kind and id of what is read
 * @param readers the reads, one per kind
 */
async function readThing(thing: string, readers: Readers): Promise<ThingOutcome> {
  const [kind, ...rest] = thing.split(":");
  const id = rest.join(":");
  try {
    return { render: await VOCABULARY[kind].read(readers, id === "" ? null : id) };
  } catch (error) {
    return { error };
  }
}
