/**
 * A predictions file scored against the labels, per cause class, and the score as text.
 */

import { readFileSync } from "node:fs";

import { compareCodeUnits } from "../../../lib/code-unit-order.ts";
import { isShaped } from "../../../lib/shaped.ts";
import type { Bar, BarVerdict, ClassCounts, Figures, LabelRow, Prediction,ScoredInput } from "../triage-sample.types.ts";
import { LABELS,loadLabels } from "./wake-labels.ts";

/** What a cause class needs to be a candidate for a small model: enough labelled readable rows, and no `wake` row missed. A missed wake is an order nobody acts on, where an over-wake only costs a turn. */
export const BAR = Object.freeze({ minRows: 5, minWakeRows: 0 });

/**
 * The bar for the week-2 sheet (a11ign#4187), declared on that row BEFORE its sample was drawn: a class passes only with 20 labelled `wake` rows and no missed wake.
 * Under 20 is "not testable this window", a result and not a failure. `--labels` selects it; the frozen #4074 sheet keeps `BAR`, which its tests pin.
 */
export const WEEK2_BAR = Object.freeze({ minRows: 0, minWakeRows: 20 });

const PERCENT = 100;

const PERCENT_DECIMALS = 1;

const percent = (part: number, whole: number): string => `${((PERCENT * part) / whole).toFixed(PERCENT_DECIMALS)}%`;

/**
 * @returns the score of a predictions file. With no `--labels` it reads the frozen #4074 sheet against `BAR`; with `--labels` it reads that
 * sheet against `WEEK2_BAR`. Either way it never reads the store and never draws.
 * @param options the predictions file, the labels file when one is named, and whether to print JSON
 * @param options.predictionsPath the file of predictions to score
 * @param options.labelsPath the labels file, or null for the frozen sheet
 * @param options.json whether the score is printed as JSON
 */
export function scored({ predictionsPath, labelsPath, json }: ScoredInput): string {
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
  }).toSorted((a, b) => b.n - a.n || compareCodeUnits(a.cause, b.cause));
}

/**
 * @param options the class's readable rows, its wake rows and its missed wakes
 * @param options.n the class's readable rows
 * @param options.wakeRows the labelled wake rows of the class
 * @param options.missed the wakes the model missed
 * @param bar the bar the class is read against
 * @returns the declared bar, applied: a missed wake fails whatever the count; a class too small to read is "not testable", not a failure
 */
function barFor({ n: rowCount, wakeRows, missed }: ClassCounts, bar: Bar): BarVerdict {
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
  if (!Array.isArray(predictions)) throw new TypeError("predictions must be a JSON array of { position, label }");
  if (predictions.length !== rows.length) throw new Error(`${predictions.length} predictions for ${rows.length} rows: a partial file is not scored`);
  const known = new Set(rows.map((row) => row.position));
  const predicted = new Map<number, string>();
  for (const entry of predictions) {
    const { position, label } = acceptedPrediction(entry, known, predicted);
    predicted.set(position, label);
  }
  return predicted;
}

function acceptedPrediction(entry: unknown, known: Set<number>, predicted: Map<number, string>): Prediction {
  const { position, label }: Partial<Prediction> = isShaped<Prediction>(entry) ? entry : {};
  if (position === undefined || !known.has(position)) throw new Error(`position ${position} is not a row of the sheet`);
  if (predicted.has(position)) throw new Error(`position ${position} is predicted twice`);
  if (label === undefined || !LABELS.includes(label)) throw new Error(`position ${position}: label ${JSON.stringify(label)} is not one of ${LABELS.join(" | ")}`);
  return { position, label };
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
