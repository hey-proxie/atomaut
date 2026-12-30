/** THE PROVIDER'S ROUTING DECISIONS as the decision log's lines carry them: which lines are one, and what each answered. PURE. */
import type { AnsweredLine, DecisionsRead, Given, LogLineReading, ParsedDecision, RoutingDecision, Scored } from "../route-accuracy.types.ts";

export const SCORED: readonly Scored[] = Object.freeze(["score", "mechanical"] as const);

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const ROW_ID = /^row-(\d+)$/;

/**
 * THE PROVIDER'S ROUTING DECISIONS out of the decision log, a line being its raw text or already parsed. Only a `model-routing` REQUEST that was `via: "jev"` is one: an outcome line carries no answers, and a
 * request every answer of which failed (`via: "none"`) is the provider not answering. A line that names a request and is not the shape `decision-provider` writes is counted, not dropped.
 * @param lines the decision log's lines, each its raw text or already parsed
 */
export function routingDecisionsIn(lines: readonly unknown[]): DecisionsRead {
  const decisions: RoutingDecision[] = [];
  let unreadable = 0;
  for (const raw of lines) {
    const reading = readLogLine(raw);
    if (reading.kind === "unreadable") unreadable += 1;
    else if (reading.kind === "decision") decisions.push(reading.decision);
  }
  return { decisions, unreadable };
}

/**
 * Whether a parsed log line is a `model-routing` request the provider was asked by (`via: jev`), with the answers it carries.
 * @param line the parsed line
 */
const isRequestLine = (line: unknown): line is AnsweredLine => isRecord(line) && isRecord(line.answers) && isJevRequestUse(line);
/**
 * Whether a log line names a `model-routing` use that the provider was asked by.
 * @param line the parsed line
 */
const isJevRequestUse = (line: Record<string, unknown>): boolean => line.use === "model-routing" && line.via === "jev";

function readLogLine(raw: unknown): LogLineReading {
  if (typeof raw === "string" && raw.trim() === "") return { kind: "skip" };
  const parsed = typeof raw === "string" ? parseDecision(raw) : { ok: true, line: raw };
  if (!parsed.ok) return { kind: "unreadable" };
  const line = parsed.line;
  if (!isRequestLine(line)) return { kind: "skip" };
  const row = typeof line.id === "string" ? Number(ROW_ID.exec(line.id)?.[1]) : NaN;
  if (!Number.isSafeInteger(row) || typeof line.at !== "number") return { kind: "unreadable" };
  return { kind: "decision", decision: { row, at: line.at, answers: answersOf(line.answers) } };
}

function answersOf(raw: Record<string, unknown>): RoutingDecision["answers"] {
  const answers: RoutingDecision["answers"] = {};
  for (const question of SCORED) {
    const given = givenOf(raw[question]);
    if (given !== undefined) answers[question] = given;
  }
  return answers;
}

function parseDecision(raw: string): ParsedDecision {
  try { return { ok: true, line: JSON.parse(raw) }; } catch { return { ok: false }; }
}

/**
 * The provider's answer to one question, or `undefined` when it gave none: a held-back answer is its `asked`, and an answer with no confidence was never the provider's.
 * @param raw one question's answer as the log wrote it
 */
function givenOf(raw: unknown): Given | undefined {
  if (!isRecord(raw) || typeof raw.confidence !== "number" || !Number.isFinite(raw.confidence)) return undefined;
  const value = raw.fellBack === true ? raw.asked : raw.value;
  return typeof value === "string" || typeof value === "number" ? { value, confidence: raw.confidence } : undefined;
}
