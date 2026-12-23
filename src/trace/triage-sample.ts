import { createHash } from "node:crypto";
import { readFileSync, realpathSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { defaultStore } from "./otel-receiver.ts";
import { readStore } from "./store.ts";
import type { TraceEvent } from "./store.ts";

/** The seats whose wakes would be routed through a small model. */
export const MANAGERS = ["ceo", "product-manager", "orchestrator"];
export const DEFAULT_SIZE = 100;
/** A wake whose ledger line named no cause is its own stratum and never dropped. */
export const NO_CAUSE = "(no cause)";
const MS_PER_DAY = 86_400_000;
const WEEK_DAYS = 7;
const UINT32 = 2 ** 32;
const SEED_BYTES = 4;
const COST_DECIMALS = 4;

/** What a wake's cost is. A wake with no turn is `no turn`, never free; one with an unpriced turn is a FLOOR. */
export const COST = Object.freeze({ PRICED: "priced", FLOOR: "floor (a turn has no price)", UNPRICED: "not priced", NO_TURN: "no turn" });
/** The only keys a printed row carries (see the header). `wakeId` is on the drawn row beside these and is not printed. */
export const SHOWN = Object.freeze(["n", "cause", "causeKey", "session", "cost"]);
export const LABELS = Object.freeze(["wake", "digest", "drop"]);

/**
 * Plain code-unit order, because `localeCompare` follows the machine's locale and a draw must not.
 * @param a the first text
 * @param b the second text
 */
const byText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

const causeOf = (wake: TraceEvent): string => wake.cause ?? NO_CAUSE;

/** What a cause class needs to be a candidate for a small model: enough labelled readable rows, and no `wake` row missed. A missed wake is an order nobody acts on, where an over-wake only costs a turn. */
export const BAR = Object.freeze({ minRows: 5, minWakeRows: 0 });
/**
 * The bar for the week-2 sheet (a11ign#4187), declared on that row BEFORE its sample was drawn: a class passes only with 20 labelled `wake` rows and no missed wake.
 * Under 20 is "not testable this window", a result and not a failure. `--labels` selects it; the frozen #4074 sheet keeps `BAR`, which its tests pin.
 */
export const WEEK2_BAR = Object.freeze({ minRows: 0, minWakeRows: 20 });
type Bar = Readonly<{ minRows: number; minWakeRows: number; }>;
const LABELS_FILE = new URL("./triage-labels-4074.json", import.meta.url);
const PERCENT = 100;
const PERCENT_DECIMALS = 1;

type LabelRow = { position: number; session: string; cause: string; causeKey: string; cost: string; label: string; excluded: boolean };
type Figures = { n: number; agree: number; confusion: Record<string, Record<string, number>>; missedWakes: number[] };

const percent = (part: number, whole: number): string => `${((PERCENT * part) / whole).toFixed(PERCENT_DECIMALS)}%`;

/** Flags that take no value; every other flag takes the next argument, and `--cause` may repeat */
const SWITCHES = new Set(["json", "prompt"]);

export type Args = {
  seed: string; size: number; from: number; to: number; store: string; json: boolean;
  score: string | null; labels: string | null; causes: string[]; prompt: boolean;
};

const USAGE = `usage: node src/trace/triage-sample.ts --seed <text> [--size 100] [--from <iso>] [--to <iso>] [--store <path>] [--cause <class>]... [--json]
       node src/trace/triage-sample.ts --score <predictions.json> [--labels <labels.json>] [--json]   (no --labels: the frozen #4074 sheet; never draws)
       node src/trace/triage-sample.ts --prompt   (what a model is shown)
`;

async function main() {
  try {
    const args = parseArgs(process.argv.slice(2));
    if (args.prompt) process.stdout.write(renderPrompt(loadLabels()));
    else process.stdout.write(args.score === null ? sampled(args) : scored({ predictionsPath: args.score, labelsPath: args.labels, json: args.json }));
  } catch (error) {
    process.stderr.write(`triage-sample: ${error instanceof Error ? error.message : String(error)}\n${USAGE}`);
    process.exitCode = 1;
  }
}

/**
 * @param file the sheet to read, the frozen #4074 one by default
 * @returns a labelled sheet, the frozen #4074 one by default. REFUSED unless it is whole: a score over a duplicated position, or a row no cause can explain, reads as a score over the sample.
 */
export function loadLabels(file: string | URL = LABELS_FILE): { definitions: Record<string, string>; rows: LabelRow[]; } {
  const sheet = JSON.parse(readFileSync(file, "utf8"));
  if (!sheet?.definitions || !Array.isArray(sheet.rows)) throw new Error(`${file} is not a labelled sheet: it needs "definitions" and "rows"`);
  const positions = new Set<number>();
  for (const row of sheet.rows) refuseBadRow(row, positions);
  return sheet;
}

function refuseBadRow(row: LabelRow, positions: Set<number>) {
  if (positions.has(row.position)) throw new Error(`position ${row.position} is labelled twice`);
  positions.add(row.position);
  if (!LABELS.includes(row.label)) throw new Error(`position ${row.position}: label ${JSON.stringify(row.label)} is not one of ${LABELS.join(" | ")}`);
  if (typeof row.cause !== "string" || row.cause === "") throw new Error(`position ${row.position} names no cause: an unreadable row is "${NO_CAUSE}", never blank`);
}

/**
 * @returns the score of a predictions file. With no `--labels` it reads the frozen #4074 sheet against `BAR`; with `--labels` it reads that
 * sheet against `WEEK2_BAR`. Either way it never reads the store and never draws.
 * @param options the predictions file, the labels file when one is named, and whether to print JSON
 * @param options.predictionsPath the file of predictions to score
 * @param options.labelsPath the labels file, or null for the frozen sheet
 * @param options.json whether the score is printed as JSON
 */
function scored({ predictionsPath, labelsPath, json }: { predictionsPath: string; labelsPath: string | null; json: boolean; }): string {
  const bar = labelsPath === null ? BAR : WEEK2_BAR;
  const result = scoreTriage(loadLabels(labelsPath ?? undefined).rows, JSON.parse(readFileSync(predictionsPath, "utf8")), bar);
  return json ? `${JSON.stringify(result, null, 2)}\n` : renderScore(result);
}

/**
 * Score predictions against the labels.
 * The unreadable rows were labelled `wake` so none is dropped; they prove nothing, so every figure is given with and without them.
 * @param labels the rows of the sheet
 * @param predictions `[{ position, label }]`, one per row
 * @param bar the bar the classes are read against
 */
export function scoreTriage(labels: LabelRow[], predictions: unknown, bar: Bar = BAR) {
  const predicted = predictedBy(labels, predictions);
  const readable = labels.filter((row) => !row.excluded);
  const excluded = labels.filter((row) => row.excluded);
  return {
    withExcluded: figuresOf(labels, predicted),
    withoutExcluded: figuresOf(readable, predicted),
    excluded: { positions: excluded.map((row) => row.position), predicted: excluded.map((row) => ({ position: row.position, label: row.label, predicted: predicted.get(row.position) })) },
    classes: classesOf(readable, predicted, bar),
    bar,
  };
}

function figuresOf(rows: LabelRow[], predicted: Map<number, string>): Figures {
  const confusion = Object.fromEntries(LABELS.map((label) => [label, Object.fromEntries(LABELS.map((guess) => [guess, 0]))]));
  for (const row of rows) confusion[row.label][predicted.get(row.position) as string] += 1;
  const missedWakes = rows.filter((row) => row.label === "wake" && predicted.get(row.position) !== "wake").map((row) => row.position);
  return { n: rows.length, agree: LABELS.reduce((sum, label) => sum + confusion[label][label], 0), confusion, missedWakes };
}

function classesOf(readable: LabelRow[], predicted: Map<number, string>, bar: Bar) {
  const byCause: Map<string, LabelRow[]> = new Map();
  for (const row of readable) byCause.set(row.cause, [...(byCause.get(row.cause) ?? []), row]);
  return [...byCause].map(([cause, rows]) => {
    const missedWakes = figuresOf(rows, predicted).missedWakes;
    const wakeRows = rows.filter((row) => row.label === "wake").length;
    return { cause, n: rows.length, wakeRows, missedWakes, bar: barFor({ n: rows.length, wakeRows, missed: missedWakes.length }, bar) };
  }).sort((a, b) => b.n - a.n || byText(a.cause, b.cause));
}

/**
 * @param options the class's readable rows, its wake rows and its missed wakes
 * @param options.n the class's readable rows
 * @param options.wakeRows the labelled wake rows of the class
 * @param options.missed the wakes the model missed
 * @param bar the bar the class is read against
 * @returns the declared bar, applied: a missed wake fails whatever the count; a class too small to read is "not testable", not a failure
 */
function barFor({ n: rowCount, wakeRows, missed }: { n: number; wakeRows: number; missed: number; }, bar: Bar): { passed: boolean; verdict: string; } {
  if (missed > 0) return { passed: false, verdict: "fail: missed a wake" };
  if (rowCount < bar.minRows) return { passed: false, verdict: `fail: fewer than ${bar.minRows} readable rows` };
  if (wakeRows < bar.minWakeRows) return { passed: false, verdict: `not testable this window: ${wakeRows} wake rows, need ${bar.minWakeRows}` };
  return { passed: true, verdict: wakeRows === 0 ? "candidate (no wake row in the class: the no-miss half is untested)" : "candidate" };
}

/**
 * Refuse what cannot be scored honestly: a score over a partial or duplicated file reads as a score over the sample.
 * @param rows the sheet's rows, which the predictions must match one for one
 * @param predictions the parsed predictions file, an array of { position, label }
 * @returns the predicted label by position
 */
function predictedBy(rows: LabelRow[], predictions: unknown): Map<number, string> {
  if (!Array.isArray(predictions)) throw new Error("predictions must be a JSON array of { position, label }");
  if (predictions.length !== rows.length) throw new Error(`${predictions.length} predictions for ${rows.length} rows: a partial file is not scored`);
  const known = new Set(rows.map((row) => row.position));
  const predicted = new Map();
  for (const entry of predictions) {
    refuseBadPrediction(entry, known, predicted);
    predicted.set(entry.position, entry.label);
  }
  return predicted;
}

function refuseBadPrediction(entry: any, known: Set<number>, predicted: Map<number, string>) {
  if (!known.has(entry?.position)) throw new Error(`position ${entry?.position} is not a row of the sheet`);
  if (predicted.has(entry.position)) throw new Error(`position ${entry.position} is predicted twice`);
  if (!LABELS.includes(entry.label)) throw new Error(`position ${entry.position}: label ${JSON.stringify(entry.label)} is not one of ${LABELS.join(" | ")}`);
}

export function renderScore(score: ReturnType<typeof scoreTriage>): string {
  const classes = score.classes.map((one) => `  ${one.cause.padEnd(Math.max(...score.classes.map((c) => c.cause.length)))}  n ${String(one.n).padStart(2)}  wake rows ${String(one.wakeRows).padStart(2)}  missed ${one.missedWakes.length}  ${one.bar.verdict}`);
  const apart = score.excluded.predicted.map((one) => `  ${one.position}: labelled ${one.label}, predicted ${one.predicted}`);
  return [
    ...figureLines("WITH the six unreadable rows", score.withExcluded),
    ...figureLines("WITHOUT them (the figure to read)", score.withoutExcluded),
    "",
    `the six unreadable rows, apart (positions ${score.excluded.positions.join(", ")}):`, ...apart,
    "",
    `the bar, per cause class (${describeBar(score.bar)}; a pass is a candidate, never proved):`, ...classes, "",
  ].join("\n");
}

function figureLines(title: string, { n: rowCount, agree, confusion, missedWakes }: Figures): string[] {
  const rows = LABELS.map((label) => `  labelled ${label.padEnd("digest".length)} -> ${LABELS.map((guess) => `${guess} ${String(confusion[label][guess]).padStart(2)}`).join("  ")}`);
  return [`${title}: n ${rowCount}, agreement ${agree}/${rowCount} (${percent(agree, rowCount)}), missed wakes ${missedWakes.length}${missedWakes.length > 0 ? ` (positions ${missedWakes.join(", ")})` : ""}`, ...rows];
}

/**
 * @param bar the bar to describe
 * @returns the bar in words, as the printed score states it
 */
function describeBar(bar: Bar): string {
  const parts = [bar.minRows > 0 ? `${bar.minRows} readable rows` : null, bar.minWakeRows > 0 ? `${bar.minWakeRows} wake rows` : null].filter((part) => part !== null);
  return `>= ${parts.join(" and >= ")} and no missed wake`;
}

/**
 * @param args the parsed command line
 * @returns the sampler's output: it is the only mode that reads the store
 */
function sampled(args: Args): string {
  const sample = drawTriageSample({ events: readStore(args.store), seed: args.seed, size: args.size, from: args.from, to: args.to, causes: args.causes });
  return args.json ? `${JSON.stringify(sample, null, 2)}\n` : `${renderProvenance(sample, args)}\n\n${renderSheet(sample)}`;
}

/**
 * Draw the sample.
 * @param input the events to draw from, the seed, the sample's size, the window and the strata to draw
 * @param input.events the store's events, whose manager wakes are the sample's population
 * @param input.seed the draw's seed: an unseeded draw cannot be reproduced
 * @param input.size the number of places in the sample
 * @param input.from the window's start, inclusive, epoch ms
 * @param input.to the window's end, exclusive, epoch ms
 * @param input.sessions whose wakes are the population
 * @param input.causes the causes to restrict the draw to; all of them when none is named
 */
export function drawTriageSample(input: { events: TraceEvent[]; seed: string; size?: number; from: number; to: number; sessions?: string[]; causes?: string[]; }): { rows: Array<{ wakeId: string; n: number; cause: string; causeKey: string | null; session: string; cost: { usd: number | null; state: string; turns: number; }; }>; strata: Array<{ cause: string; wakes: number; drawn: number; }>; population: number; causes: string[]; } {
  const { strata, size, seed, population } = checked(input);
  const turnsOf = turnsByWake(input.events);
  const counts = new Map([...strata].map(([cause, wakes]) => [cause, wakes.length]));
  const quota = allocate(counts, size);
  const drawn = [...strata].flatMap(([cause, wakes]) => shuffled(wakes, `${seed}\t${cause}`, (wake) => wake.id).slice(0, quota.get(cause)));
  const rows = shuffled(drawn, `${seed}\torder`, (wake) => wake.id).map((wake, index) => ({
    wakeId: wake.id, n: index + 1, cause: causeOf(wake), causeKey: wake.causeKey, session: wake.session, cost: costOf(wake, turnsOf),
  }));
  const strataReport = [...strata].map(([cause, wakes]) => ({ cause, wakes: wakes.length, drawn: quota.get(cause) ?? 0 })).sort((a, b) => b.wakes - a.wakes || byText(a.cause, b.cause));
  return { rows, strata: strataReport, population, causes: input.causes ?? [] };
}

function checked({ events, seed, size = DEFAULT_SIZE, from, to, sessions = MANAGERS, causes = [] }: { events: TraceEvent[]; seed: string; size?: number; from: number; to: number; sessions?: string[]; causes?: string[]; }) {
  if (typeof seed !== "string" || seed === "") throw new Error("a seed is required: an unseeded draw cannot be reproduced");
  if (!Number.isInteger(size) || size < 1) throw new Error(`size must be a positive integer, got ${size}`);
  if (!(from < to)) throw new Error("the window is empty: `from` must be before `to`");
  const inWindow = managerWakes(events, { from, to, sessions });
  if (inWindow.length === 0) throw new Error("no manager wake in the window: there is nothing to draw, and an empty sample is not a sample of zero causes");
  const wakes = restrictedTo(inWindow, causes);
  const strata = strataOf(wakes);
  if (strata.size > size) throw new Error(`${strata.size} causes in the window and only ${size} places: a sample cannot show every cause`);
  return { strata, size, seed, population: wakes.length };
}

/**
 * @param wakes the manager wakes of the window
 * @param causes the cause names to keep, or none for all
 * @returns the wakes of the named causes, or all of them when none is named. A name no wake in the window carries is REFUSED: a typo would draw nothing, and an empty draw reads as a pass.
 */
function restrictedTo(wakes: TraceEvent[], causes: string[]): TraceEvent[] {
  const unknown = causes.filter((cause) => !wakes.some((wake) => causeOf(wake) === cause));
  if (unknown.length > 0) throw new Error(`no manager wake in the window has cause ${unknown.join(", ")}: a typo would draw nothing`);
  return causes.length === 0 ? wakes : wakes.filter((wake) => causes.includes(causeOf(wake)));
}

/**
 * @param events the store's events
 * @param options the window and the sessions to keep
 * @param options.from the window's start, inclusive, epoch ms
 * @param options.to the window's end, exclusive, epoch ms
 * @param options.sessions the sessions whose wakes are kept
 * @returns the manager wakes with `from <= at < to`, once per id
 */
function managerWakes(events: TraceEvent[], { from, to, sessions }: { from: number; to: number; sessions: string[]; }): TraceEvent[] {
  const wakes = events.filter((event) => event.kind === "wake" && sessions.includes(event.session) && event.at >= from && event.at < to);
  return [...new Map(wakes.map((wake) => [wake.id, wake])).values()];
}

function strataOf(wakes: TraceEvent[]): Map<string, TraceEvent[]> {
  const strata: Map<string, TraceEvent[]> = new Map();
  for (const wake of wakes) strata.set(causeOf(wake), [...(strata.get(causeOf(wake)) ?? []), wake]);
  return strata;
}

/**
 * @param events the store's events
 * @returns turns by the wake id they carry
 */
function turnsByWake(events: TraceEvent[]): Map<string, TraceEvent[]> {
  const byWake: Map<string, TraceEvent[]> = new Map();
  for (const event of events) {
    if (event.kind !== "turn" || !event.wakeId) continue;
    byWake.set(event.wakeId, [...(byWake.get(event.wakeId) ?? []), event]);
  }
  return byWake;
}

/**
 * The cost of one wake: every turn of the wake's own session that carries its id, sidechains included (a subagent's turn is the wake's spend), summed.
 * @param wake the wake whose cost is summed
 * @param turnsOf by wake id
 */
function costOf(wake: TraceEvent, turnsOf: Map<string, TraceEvent[]>): { usd: number | null; state: string; turns: number; } {
  const turns = (turnsOf.get(wake.id) ?? []).filter((turn) => turn.session === wake.session);
  if (turns.length === 0) return { usd: null, state: COST.NO_TURN, turns: 0 };
  const priced = turns.filter((turn) => typeof turn.costUsd === "number");
  if (priced.length === 0) return { usd: null, state: COST.UNPRICED, turns: turns.length };
  const usd = Number(priced.reduce((sum, turn) => sum + (turn.costUsd as number), 0).toFixed(COST_DECIMALS));
  return { usd, state: priced.length === turns.length ? COST.PRICED : COST.FLOOR, turns: turns.length };
}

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
  let open = [...counts.keys()];
  let spare = size - counts.size;
  for (let full = causesWithinShare(open, spare, wakesOf); full.length > 0; full = causesWithinShare(open, spare, wakesOf)) {
    spare -= full.reduce((sum, cause) => sum + wakesOf(cause) - 1, 0);
    open = open.filter((cause) => !full.includes(cause));
  }
  for (const cause of counts.keys()) if (!open.includes(cause)) quota.set(cause, wakesOf(cause));
  return shareRemainder({ quota, counts, open, spare });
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

/**
 * A seeded shuffle that does not depend on the order the input arrived in: the items are sorted by `keyOf` first, so a store read in another order draws the same.
 * @param items the items to shuffle
 * @param seed the text the shuffle is seeded from
 * @param keyOf the text each item is sorted by before the shuffle
 */
function shuffled<T>(items: T[], seed: string, keyOf: (item: T) => string): T[] {
  const next = generatorFor(seed);
  const out = items.toSorted((a, b) => byText(keyOf(a), keyOf(b)));
  for (let last = out.length - 1; last > 0; last--) {
    const swap = Math.floor(next() * (last + 1));
    [out[last], out[swap]] = [out[swap], out[last]];
  }
  return out;
}

/**
 * A small deterministic generator (mulberry32), seeded from a hash so that any string is a seed and a seed of `4074` and one of `4075` are unrelated streams.
 * @param seed the text the generator's state is hashed from
 * @returns uniform in [0, 1)
 */
function generatorFor(seed: string): () => number {
  let state = createHash("sha256").update(seed).digest().readUIntBE(0, SEED_BYTES);
  return () => {
    state = (state + 0x6d2b79f5) % UINT32;
    let mixed = Math.imul(state ^ (state >>> 15), state | 1);
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);
    return (((mixed ^ (mixed >>> 14)) >>> 0)) / UINT32;
  };
}

/**
 * The sheet a human labels: one line per wake, a blank for the label, and nothing but the `SHOWN` facts. The strata sizes are NOT on it (they are in `renderProvenance`, for whoever
 * posts it), so the labeller is not told how common a cause is.
 * It leaves out what would hint at the answer: an order's size, lateness and time, and how common its cause is.
 * @param sample the drawn sample, as drawTriageSample returns it
 */
export function renderSheet(sample: ReturnType<typeof drawTriageSample>): string {
  const header = `label each wake as one of: ${LABELS.join(" | ")}\n`;
  const lines = sample.rows.map((row) => `${String(row.n).padStart(3)}. [   ]  ${row.session}  ${row.cause}  ${row.causeKey ?? "(no ledger line)"}  cost ${costText(row.cost)}`);
  return `${header}${lines.join("\n")}\n`;
}

function costText({ usd, state }: { usd: number | null; state: string; }): string {
  if (usd === null) return state;
  return state === COST.PRICED ? `$${usd.toFixed(COST_DECIMALS)}` : `>= $${usd.toFixed(COST_DECIMALS)} (${state})`;
}

/**
 * How the draw was made, to go beside the sheet: the command's inputs and each cause's wakes and places. Kept apart from the sheet on purpose.
 * @param sample the drawn sample, as drawTriageSample returns it
 * @param options the command's inputs
 * @param options.seed the draw's seed
 * @param options.from the window's start, epoch ms
 * @param options.to the window's end, epoch ms
 */
export function renderProvenance(sample: ReturnType<typeof drawTriageSample>, { seed, from, to }: { seed: string; from: number; to: number; }): string {
  const lines = sample.strata.map((one) => `  ${one.cause}: ${one.drawn} of ${one.wakes}`);
  const scope = sample.causes.length === 0 ? "manager wakes" : `manager wakes of cause ${sample.causes.join(", ")}`;
  return [
    `seed ${seed}, window ${new Date(from).toISOString()} to ${new Date(to).toISOString()} (from inclusive, to exclusive), ${sample.rows.length} drawn of ${sample.population} ${scope} (MEASURED from the store).`,
    "stratified by cause: one place each, the rest in proportion, a cause with fewer wakes than its share contributes all of them.",
    ...lines,
  ].join("\n");
}

export function parseArgs(argv: string[]): Args {
  const { flags, causes } = flagsAndCausesOf(argv);
  const { from, to } = timesOf(flags);
  validFlags(flags, causes);
  return {
    seed: flags.get("seed") ?? "", size: flags.has("size") ? Number(flags.get("size")) : DEFAULT_SIZE, from, to,
    store: flags.get("store") ?? defaultStore(), json: flags.has("json"),
    score: flags.get("score") ?? null, labels: flags.get("labels") ?? null, causes, prompt: flags.has("prompt"),
  };
}

function flagsAndCausesOf(argv: string[]): { flags: Map<string, string>; causes: string[] } {
  const flags = new Map<string, string>();
  const causes: string[] = [];
  for (let argIndex = 0; argIndex < argv.length; argIndex++) {
    const name = flagName(argv[argIndex]);
    if (SWITCHES.has(name)) flags.set(name, "true");
    else if (name === "cause") causes.push(argv[++argIndex] ?? "");
    else flags.set(name, argv[++argIndex]);
  }
  return { flags, causes };
}

/**
 * The window's ends: --from and --to as ISO times, or the week ending at `to` when they are not named. A time that is not an ISO time is thrown.
 * @param flags the parsed command line
 * @returns the window's ends
 */
function timesOf(flags: Map<string, string>): { from: number; to: number; } {
  const to = flags.has("to") ? Date.parse(flags.get("to") ?? "") : Date.now();
  const from = flags.has("from") ? Date.parse(flags.get("from") ?? "") : to - WEEK_DAYS * MS_PER_DAY;
  if (Number.isNaN(to) || Number.isNaN(from)) throw new Error("--from and --to take an ISO time, e.g. 2026-10-01T08:40:00Z");
  return { from, to };
}

/**
 * The flags that must hold before a draw: every ask named, and --labels and --cause not asking for what --score alone cannot answer.
 * @param flags the parsed command line
 * @param causes the cause classes --cause named
 */
function validFlags(flags: Map<string, string>, causes: string[]): void {
  if (flags.has("score") && !flags.get("score")) throw new Error("--score takes a predictions file");
  if (flags.has("labels") && !flags.get("labels")) throw new Error("--labels takes a labels file");
  if (causes.some((cause) => cause === "")) throw new Error("--cause takes a cause class name");
  if (flags.has("labels") && !flags.has("score")) throw new Error("--labels reads the labels a score is read against: it needs --score");
  if (causes.length > 0 && flags.has("score")) throw new Error("--cause restricts the draw: it has no meaning with --score");
}

function flagName(flag: string) {
  if (!flag.startsWith("--")) throw new Error(`unexpected argument ${flag}`);
  return flag.slice(2);
}

/**
 * What the model is shown: the three label definitions and the printed columns of every row, in the sheet's order. Exactly what the labeller had, so a disagreement is not explained by information
 * the labeller lacked: no order text, no state, no label, no `excluded` mark.
 * @param options the model's definitions of the labels and the rows it is shown
 * @param options.definitions the definition of each label
 * @param options.rows the rows, in the sheet's order
 */
export function renderPrompt({ definitions, rows }: { definitions: Record<string, string>; rows: LabelRow[]; }): string {
  const rules = LABELS.map((label) => `- ${label}: ${definitions[label]}`).join("\n");
  const lines = rows.map((row) => `${String(row.position).padStart(3)}.  ${row.session}  ${row.cause}  ${row.causeKey}  cost ${row.cost}`);
  return [
    `Each line below is one wake of a manager seat in an agent organisation: position, session, cause, cause key, and what the wake cost. Label each wake as one of: ${LABELS.join(" | ")}.`,
    rules,
    `Answer with ONLY a JSON array of ${rows.length} objects, one per line below and in order, like [{"position": 1, "label": "wake"}]. No other text.`,
    "", ...lines, "",
  ].join("\n");
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) await main();
