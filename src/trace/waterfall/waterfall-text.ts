/**
 * The waterfall as text, the form the report prints.
 */
import { duration, stamp } from "./time-text.ts";
import { type Phase, type Run, type Spend, type Wait, type Waterfall } from "./index.types.ts";
import type { RenderInput, RunLinesOptions } from "./waterfall-text.types.ts";

const COST_DECIMALS = 4;

/**
 * The waterfall as text.
 * @param wf the waterfall to print
 * @param input the title and the reading time
 * @param input.title the title of the row
 * @param input.now when the reading was taken
 */
export function renderWaterfall(wf: Waterfall, { title, now }: RenderInput): string[] {
  const lines = [`WATERFALL ${title}  (read ${stamp(now)}Z)`];
  if (wf.start === null) return [...lines, "  no phase has a record in the store: nothing to draw (is the row's GitHub history ingested? widen --since)"];
  const waiting = wf.whole.wallClockMs - wf.whole.workingMs - wf.whole.unexplainedMs;
  lines.push(`  whole row ${stamp(wf.start)} -> ${wf.open ? "OPEN" : stamp(wf.end as number)}: wall-clock ${duration(wf.whole.wallClockMs)} = WORKING ${duration(wf.whole.workingMs)} + WAITING ${duration(waiting)} + unexplained ${duration(wf.whole.unexplainedMs)}`,
    `  spend: ${spendText(wf.spend)}`, ...Object.entries(wf.spend.bySession).map(([session, spend]) => `    ${session.padEnd(22)} ${spendText(spend)}`));
  for (const phase of wf.phases) lines.push(...phaseLines(phase));
  if (wf.between.runs.length > 0 || wf.between.spend.turns > 0) lines.push(...phaseLines(wf.between));
  lines.push("  phases overlap, so their wall-clocks add to more than the row's; EXCLUSIVE counts each moment once and adds up to it");
  return lines;
}

function spendText(spend: Spend) {
  const dollars = spend.priced === 0 ? (spend.turns === 0 ? "no turns" : "$? (no priced turn)") : `${spend.unpriced > 0 ? ">= " : ""}$${spend.dollars.toFixed(COST_DECIMALS)}`;
  return `${dollars} over ${spend.priced} priced turns${spend.unpriced > 0 ? `, ${spend.unpriced} UNPRICED (not counted as 0)` : ""}, ${spend.tokens.toLocaleString("en-US")} tokens`;
}

function phaseLines(phase: Phase) {
  const head = `  ${phase.phase.padEnd(7)} ${phase.state.toUpperCase()}`;
  if (phase.runs.length === 0) return [`${head}  ${phase.why ?? ""}`];
  const waiting = phase.wallClockMs - phase.workingMs - phase.unexplainedMs;
  const lines = [`${head}  wall-clock ${duration(phase.wallClockMs)} (exclusive ${duration(phase.exclusiveMs)}) = WORKING ${duration(phase.workingMs)} + WAITING ${duration(waiting)} + unexplained ${duration(phase.unexplainedMs)}`,
    `      spend by the turns that ended in it: ${spendText(phase.spend)}`];
  const sessions = Object.entries(phase.spend.bySession);
  if (sessions.length > 1) lines.push(...sessions.map(([session, spend]) => `        ${session.padEnd(20)} ${spendText(spend)}`));
  for (const run of phase.runs) lines.push(...runLines(run, { alone: phase.runs.length === 1 }));
  for (const repeat of phase.repeats) lines.push(`      REPEAT ${repeat.kind}: ${repeat.summary}`, ...repeat.evidence.map((line) => `        evidence: ${line}`));
  return lines;
}

/**
 * `alone`: the phase's only run, whose totals its header line already carries
 * @param run the run to print
 * @param input the printing options
 * @param input.alone whether it is the phase's only run
 */
function runLines(run: Run, { alone }: RunLinesOptions) {
  const where = run.state === "open" ? `${stamp(run.from)} -> OPEN (still running at the reading)` : `${stamp(run.from)} -> ${stamp(run.end)}${run.state === "cut" ? " (CUT at the close: no ending record)" : ""}`;
  const totals = `        wall-clock ${duration(run.wallClockMs)} = WORKING ${duration(run.workingMs)} + WAITING ${duration(run.wallClockMs - run.workingMs - run.unexplainedMs)} + unexplained ${duration(run.unexplainedMs)}`;
  return [`      ${run.label}: ${where}`, ...(alone ? [] : [totals]), ...run.waits.map(waitLine), ...(run.note ? [`        note: ${run.note}`] : [])];
}

const waitLine = (wait: Wait) => `        WAITING ${duration(wait.ms).padStart(9)}  ${wait.label}${wait.inferred ? `  [INFERRED from: ${wait.evidence.join("; ")}]` : ""}`;
