/**
 * The texts a drawn or labelled sample is read from: the sheet a human labels, how it was drawn, and the prompt a model is shown.
 */

import type { CostText, LabelSheet,ProvenanceOptions } from "../triage-sample.types.ts";
import type { drawTriageSample} from "./draw.ts";
import { COST, COST_DECIMALS } from "./draw.ts";
import { LABELS } from "./wake-labels.ts";

/** The only keys a printed row carries (see the header). `wakeId` is on the drawn row beside these and is not printed. */
export const SHOWN = Object.freeze(["n", "cause", "causeKey", "session", "cost"]);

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

function costText({ usd, state }: CostText): string {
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
export function renderProvenance(sample: ReturnType<typeof drawTriageSample>, { seed, from, to }: ProvenanceOptions): string {
  const lines = sample.strata.map((one) => `  ${one.cause}: ${one.drawn} of ${one.wakes}`);
  const scope = sample.causes.length === 0 ? "manager wakes" : `manager wakes of cause ${sample.causes.join(", ")}`;
  return [
    `seed ${seed}, window ${new Date(from).toISOString()} to ${new Date(to).toISOString()} (from inclusive, to exclusive), ${sample.rows.length} drawn of ${sample.population} ${scope} (MEASURED from the store).`,
    "stratified by cause: one place each, the rest in proportion, a cause with fewer wakes than its share contributes all of them.",
    ...lines,
  ].join("\n");
}

/**
 * What the model is shown: the three label definitions and the printed columns of every row, in the sheet's order. Exactly what the labeller had, so a disagreement is not explained by information
 * the labeller lacked: no order text, no state, no label, no `excluded` mark.
 * @param options the model's definitions of the labels and the rows it is shown
 * @param options.definitions the definition of each label
 * @param options.rows the rows, in the sheet's order
 */
export function renderPrompt({ definitions, rows }: LabelSheet): string {
  const rules = LABELS.map((label) => `- ${label}: ${definitions[label]}`).join("\n");
  const lines = rows.map((row) => `${String(row.position).padStart(3)}.  ${row.session}  ${row.cause}  ${row.causeKey}  cost ${row.cost}`);
  return [
    `Each line below is one wake of a manager seat in an agent organisation: position, session, cause, cause key, and what the wake cost. Label each wake as one of: ${LABELS.join(" | ")}.`,
    rules,
    `Answer with ONLY a JSON array of ${rows.length} objects, one per line below and in order, like [{"position": 1, "label": "wake"}]. No other text.`,
    "", ...lines, "",
  ].join("\n");
}
