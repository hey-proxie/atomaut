/**
 * The `--label` arguments of a filing, in every spelling `gh issue create` takes: reading them, comparing them and taking some out.
 */
import type { LabelOccurrence } from "./label-arguments.types.ts";

/**
 * `gh` resolves a `--label` name case-insensitively, so `--label=Ready` is the `ready` label. Every comparison here folds case,
 * or `Ready` boards Backlog and `Lane:Orchestrator` files unrefused.
 * @param a the first label
 * @param b the second label
 */
export const isSameLabel = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/**
 * One comma list, split the way `gh` splits it.
 * @param value the list as the filer wrote it
 */
const splitLabels = (value: string) => value.split(",").map((label) => label.trim()).filter(Boolean);

/**
 * Every label the filer gave, in any spelling. `row-file` composed its own labels beside these without
 * reading them, so a filer who said what they meant got both meanings.
 * @param argv the arguments the filing was asked with
 * @returns the label names given
 */
export function labelValuesFromArgv(argv: string[]): string[] {
  return labelOccurrences(argv).flatMap((occurrence) => occurrence.values);
}

/**
 * Where each `--label` sits in argv, in every spelling `gh issue create` takes: `--label X`, `--label=X`,
 * `-l X`, `-l=X`. `span` is how many argv entries the occurrence occupies.
 * @param argv the arguments the filing was asked with
 * @returns each occurrence, with its position, span and label values
 */
function labelOccurrences(argv: string[]): LabelOccurrence[] {
  const found: LabelOccurrence[] = [];
  for (let argumentIndex = 0; argumentIndex < argv.length; argumentIndex += 1) {
    const inline = /^(?:--label|-l)=(.*)$/s.exec(argv[argumentIndex]);
    if (inline) found.push({ start: argumentIndex, span: 1, values: splitLabels(inline[1]) });
    else if (hasLabelFlagAt(argv, argumentIndex)) {
      found.push({ start: argumentIndex, span: 2, values: splitLabels(argv[argumentIndex + 1]) });
      argumentIndex += 1;
    }
  }
  return found;
}

/**
 * Whether `argv[argumentIndex]` is a `--label`/`-l` flag with a value after it to read.
 * @param argv the arguments as they were given
 * @param argumentIndex the index of the argument to judge
 * @returns whether the argument is a label flag with a value to read
 */
function hasLabelFlagAt(argv: string[], argumentIndex: number): boolean {
  return (argv[argumentIndex] === "--label" || argv[argumentIndex] === "-l") && argumentIndex + 1 < argv.length;
}

/**
 * Argv with `drop`'s labels taken out of every `--label`. An occurrence left with no value is
 * removed whole, so `gh` is never handed an empty `--label`; one left untouched keeps its original spelling.
 * @param argv the arguments the filing was asked with
 * @param drop the labels to take out
 * @returns the arguments without those labels
 */
export function withoutLabels(argv: string[], drop: readonly string[]): string[] {
  const out = [];
  let next = 0;
  for (const occurrence of labelOccurrences(argv)) {
    out.push(...argv.slice(next, occurrence.start), ...occurrenceWithout(argv, occurrence, drop));
    next = occurrence.start + occurrence.span;
  }
  out.push(...argv.slice(next));
  return out;
}

function occurrenceWithout(argv: string[], { start, span, values }: ReturnType<typeof labelOccurrences>[number], drop: readonly string[]): string[] {
  const kept = values.filter((value) => drop.every((dropped) => !isSameLabel(dropped, value)));
  if (kept.length === values.length) return argv.slice(start, start + span);
  return kept.length > 0 ? ["--label", kept.join(",")] : [];
}
