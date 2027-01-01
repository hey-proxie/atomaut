/**
 * A comparison as Markdown, for a person, and as JSON, for a program. Simulated results say so on the title, the first line and every row of the cases.
 */
import { numberCell } from "../run-eval/compare.ts";
import type { OutcomePredicate } from "./report.types.ts";
import type { Change, Comparison, Pair } from "./verdict.types.ts";

/** A measure as a report shows it: its name, what a stored value is multiplied by, its decimals and its unit. */
const MEASURES = [
  { name: "quality", title: "Quality", scale: 100, digits: 1, unit: "%" },
  { name: "interventions", title: "Interventions", scale: 1, digits: 2, unit: "" },
  { name: "wallMs", title: "Elapsed", scale: 0.001, digits: 0, unit: "s" },
  { name: "tokens", title: "Tokens", scale: 1, digits: 0, unit: "" },
  { name: "costUsd", title: "Cost (USD)", scale: 1, digits: 2, unit: "" },
] as const;

/** The `comparison` as JSON text. */
export const renderJson = (comparison: Comparison): string => `${JSON.stringify(comparison, null, 2)}\n`;

/** The `comparison` as Markdown text, with a row for each paired case and a line for each trial that did not pass. PURE. */
export function renderMarkdown(comparison: Comparison): string {
  const { pairs, mode } = comparison;
  return textOf(comparison, [...section("Trials that did not pass", failureLines(pairs, () => true)), ...section("Cases", caseTable(pairs, mode))]);
}

/** The report of a `comparison` without its row for each case. A timeout or a crash keeps its line, which the totals would hide. PURE. */
export function renderSummary(comparison: Comparison): string {
  return textOf(comparison, section("Trials that did not finish", failureLines(comparison.pairs, (outcome) => outcome !== "failed")));
}

/**
 * The report's head and totals, then the lines that differ between its two lengths.
 * @param comparison what was compared
 * @param details what follows the totals and limits
 */
function textOf(comparison: Comparison, details: readonly string[]): string {
  const { verdict } = comparison;
  const lines = [...headLines(comparison), ...provenanceLines(comparison), ...(verdict === "invalid" ? [] : [...resultLines(comparison), ...details])];
  return `${lines.join("\n").trimEnd()}\n`;
}

function headLines({ verdict, reasons, mode }: Comparison): string[] {
  const warning = mode === "simulated" ? ["**Simulated results: no model ran, and nothing here measures atomaut.**", ""] : [];
  return [`# Evaluation (${mode})`, "", ...warning, `Verdict: **${verdict}**`, "", ...reasons.map((reason) => `- ${reason}`), ""];
}

function provenanceLines({ provenance, plan, planSha }: Comparison): string[] {
  const { baseline, candidate, model, effort, holdoutUses = 0, scoring } = provenance;
  const named = ({ ref, sha }: typeof baseline) => `${ref} (${sha === null ? "no such revision" : sha.slice(0, 7)})`;
  return [
    `- Baseline: ${named(baseline)}; candidate: ${named(candidate)}`,
    `- Model: ${model}, effort ${effort}`,
    `- Plan ${planSha.slice(0, 12)}: ${plan.primaryMetric}, a change of ${plan.minimumImprovement * 100} points, ${plan.minimumCases} cases, ${plan.trialsPerCase} trials each, median cost up to +${plan.maxMedianCostRise * 100}%`,
    ...(holdoutUses === 0 ? [] : [`- The holdout set has been used ${holdoutUses} times on this host, each logged with its hypothesis`]),
    ...(scoring === undefined ? [] : [`- Scoring: ${scoring.scorable} of ${scoring.calibrated} calibrated cases are scorable, and ${scoring.setAside} tests were set aside`]),
    "",
  ];
}

function resultLines(comparison: Comparison): string[] {
  const { pairs, unpaired, brokenLimits } = comparison;
  return [
    ...(pairs.length === 0 ? [] : [...totalLines(comparison), ...evidenceLines(comparison)]),
    ...section("Broken limits", brokenLimits.map((limit) => `- ${limit}`)),
    ...section("Inconclusive cases", unpairedLines(unpaired)),
  ];
}

function totalLines({ pairs, totals, mode }: Comparison): string[] {
  return [
    `## Paired totals over ${pairs.length} cases (${mode})`,
    "",
    "| Measure | Baseline | Candidate | Change |",
    "|---|---|---|---|",
    ...MEASURES.map((measure) => totalRow(measure, totals[measure.name])),
    "",
  ];
}

/** The cases in `unpaired` that are inconclusive for one reason share a line, which names each of them. */
function unpairedLines(unpaired: Comparison["unpaired"]): string[] {
  return Map.groupBy(unpaired, ({ why }) => why).entries().map(([why, cases]) => `- ${cases.map((each) => each.case).join(", ")}: ${why}`).toArray();
}

function failureLines(pairs: readonly Pair[], isListed: OutcomePredicate): string[] {
  return pairs.flatMap((pair) => (["baseline", "candidate"] as const).flatMap((arm) => pair[arm].failures
    .filter(({ outcome }) => isListed(outcome))
    .map(({ trial, outcome, reason }) => `- ${pair.case}, ${arm}, trial ${trial}: ${outcome}${reason === null ? "" : ` (${reason})`}`)));
}

const section = (title: string, lines: readonly string[]): string[] => (lines.length === 0 ? [] : [`## ${title}`, "", ...lines, ""]);

function evidenceLines({ evidence, pairs }: Comparison): string[] {
  const { wins, losses, ties, p: pValue, interval, differenceSd } = evidence;
  const mixed = (arm: "baseline" | "candidate") => pairs.filter((pair) => pair[arm].variance > 0).length;
  const range = interval === null ? "?" : interval.map((end) => (end * 100).toFixed(1)).join(" to ");
  return section("Evidence", [
    `- Cases better, worse, tied: ${wins}, ${losses}, ${ties}; sign test p = ${pValue.toFixed(4)}`,
    `- 95% interval of the change, in points: ${range}; standard deviation between cases: ${differenceSd === null ? "?" : (differenceSd * 100).toFixed(1)}`,
    `- Cases whose trials disagreed: baseline ${mixed("baseline")}, candidate ${mixed("candidate")}`,
  ]);
}

/**
 * One measure's row of the totals. A case unknown on either side is left out of both, and counted.
 * @param measure how the measure shows
 * @param change its means over the paired cases
 */
function totalRow(measure: (typeof MEASURES)[number], change: Change): string {
  const { title, scale, digits, unit } = measure;
  const shown = (value: number | null, sign = "") => (value === null ? "?" : `${sign === "+" && value > 0 ? "+" : ""}${(value * scale).toFixed(digits)}${unit === "%" && sign === "+" ? " points" : unit}`);
  const left = change.unknownCases === 0 ? "" : ` (${change.unknownCases} unknown left out)`;
  return `| ${title} | ${shown(change.baseline)} | ${shown(change.candidate)} | ${shown(change.delta, "+")}${left} |`;
}

function caseTable(pairs: readonly Pair[], mode: string): string[] {
  const cell = (pair: Pair, { name, scale, digits, unit }: (typeof MEASURES)[number]) => {
    const scaled = (value: number | null) => (value === null ? null : value * scale);
    const read = (side: "baseline" | "candidate") => pair[side][name];
    return numberCell({ before: scaled(read("baseline")), after: scaled(read("candidate")), digits, unit });
  };
  return [
    `| Source | Case | ${MEASURES.map(({ title }) => title).join(" | ")} |`,
    `|---|---|${MEASURES.map(() => "---|").join("")}`,
    ...pairs.map((pair) => `| ${mode} | ${pair.case} | ${MEASURES.map((measure) => cell(pair, measure)).join(" | ")} |`),
  ];
}
