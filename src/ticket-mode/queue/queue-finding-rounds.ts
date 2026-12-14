// @ts-check
/**
 * module: a reviewer's blocking finding, as the board matches it across rounds and quotes it, and the cap on the rounds one finding gets (HEY-83) -- PURE
 *
 * THE CAP ON THE BOARD'S ROUNDS COUNTS EVERY ROUND, WHATEVER IT ANSWERS (`MAX_FEEDBACK_ROUNDS`), so a worker and a reviewer that go over one finding again and again spend all of them on it. A finding is one line of the reviewer's
 * review, and it is the same finding when the line reads the same at another head and another line number. A review also holds text every review holds (its sections, its table, what the acceptance run said), which is no finding: two
 * reviews that share only that are about two different things.
 */
import { createHash } from "node:crypto";

/** The most rounds the board starts on one blocking finding before it hands the run to a person. */
export const MAX_ROUNDS_PER_FINDING = 2;

/** The rounds the board has started on each finding of a run, by the finding's key. */
export type FindingRounds = Readonly<Record<string, number>>;

/** A reviewer's block a round answers: the pull request it stands on, and the review's text. */
export type Finding = Readonly<{ url: string; body: string }>;

/** The most of a finding a hand-back or a Needs-you reason quotes, in characters: the card stays readable, and the whole review is on the pull request. */
export const QUOTED_FINDING_CHARS = 600;

/** The first line a reviewer's review opens with: whose review it is and at which head, never a finding. */
const OPENER = /^\*\*Review of /;

/** A fence that opens or closes a block of code. */
const FENCE = /^```/;

/** The line that starts what the acceptance run or the mutation said, which runs to the next blank line. */
const RECORD = /^\**(?:Acceptance|Mutation):/;

/** A line that reports no finding: a heading, the summary line, the verdict word, a note, or the words that there is nothing to report. */
const NOT_A_FINDING = /^(?:#{1,6}\s|\**Worst finding|VERDICT:|Note \(not a finding\)|(?:[-*]\s+)?(?:none\b|no\b.*\bfindings?\b))/i;

/** A finding reported as put right, "— fixed" or "— now resolved": a hyphenated word such as "hard-fixed" is not that. */
const PUT_RIGHT = /\s[—–-]+\s*\**(?:now )?\**(?:fixed|resolved)\b/i;

/** What a line says of a finding that is still there, whatever else it reports as fixed. */
const STILL_THERE = /\b(?:still (?:present|open|stands)|not (?:fixed|resolved))\b/i;

/** A row of the review's table whose result says its item is not met: every other row, and the table's header, is one every review holds. */
const UNMET_ROW = /\|\s*\**(?:partial|missing|deferred|not met)\b[^|]*\|?$/i;

/** A row the reviewer says is no reason to block, whatever its result reads. */
const EXCUSED = /\bnot a blocker\b/i;

/** A line the reviewer labelled as a blocker. */
const LABELLED = /^(?:[-*]\s+|\d+\.\s+)?\**(?:prior )?blocker\b/i;

/** A line that names the file and line it is about. */
const CITED = /\.\w+:\d+/;

/** One finding of a review: the key it is matched by across rounds, and the lines that state it. */
type Stated = Readonly<{ key: string; lines: readonly string[] }>;

/**
 * The words that hand a run to a person when a finding of `findings` has had {@link MAX_ROUNDS_PER_FINDING} rounds already (`rounds`), quoting the lines that are back, or null when each may have another. PURE.
 */
export function spentFindingNote(rounds: FindingRounds | undefined, findings: readonly Finding[]): string | null {
  for (const { url, body } of findings) {
    const repeated = statedFindings(body).filter(({ key }) => (rounds?.[key] ?? 0) >= MAX_ROUNDS_PER_FINDING).flatMap(({ lines }) => lines);
    if (repeated.length > 0) return `The reviewer has blocked ${url} on the same finding through ${MAX_ROUNDS_PER_FINDING} rounds: the board stopped. Respond to review starts another.\n\n${quoted(repeated)}`;
  }
  return null;
}

/** `rounds` with one more for each finding of `findings`, each counted once however many reviews state it. PURE. */
export function countedFindings(rounds: FindingRounds | undefined, findings: readonly Finding[]): FindingRounds {
  const keys = new Set(findings.flatMap(({ body }) => findingKeys(body)));
  return { ...rounds, ...Object.fromEntries([...keys].map((key) => [key, (rounds?.[key] ?? 0) + 1])) };
}

/** The findings of the review `body` as they are quoted to a person: its opening line, which sums them up, then each of them. PURE. */
export function quotedFinding(body: string): string {
  const opener = body.split("\n").map((line) => line.trim()).filter((line) => OPENER.test(line)).slice(0, 1);
  return quoted([...opener, ...findingLines(body)]);
}

/** The keys of the findings the review `body` states, each once. PURE. */
export const findingKeys = (body: string): string[] => [...new Set(statedFindings(body).map(({ key }) => key))];

/** The findings the review `body` states: each line it marks as one, or, when it marks none, everything it says as one finding, so that one stock sentence two reviews share never makes them the same. PURE. */
function statedFindings(body: string): readonly Stated[] {
  const lines = proseOf(body).filter(couldBeFinding);
  const marked = markedOf(lines);
  if (marked.length > 0) return marked.map((line) => ({ key: keyOf(line), lines: [line] }));
  return lines.length === 0 ? [] : [{ key: keyOf(lines.join(" ")), lines }];
}

/**
 * The lines of the review `body` that are its findings: those labelled as blockers and the unmet rows of its table; with neither, those that name a file and line. A review that marks none says its finding in plain words, and then every
 * line that could be one is. PURE.
 */
export function findingLines(body: string): string[] {
  const lines = proseOf(body).filter(couldBeFinding);
  const marked = markedOf(lines);
  return marked.length > 0 ? marked : lines;
}

/** The lines of `lines` the reviewer marked as findings. PURE. */
function markedOf(lines: readonly string[]): string[] {
  const labelled = lines.filter((line) => LABELLED.test(line) || line.startsWith("|"));
  return labelled.length > 0 ? labelled : lines.filter((line) => CITED.test(line));
}

/** The lines of `body` outside its fenced code and its acceptance and mutation records. PURE. */
function proseOf(body: string): string[] {
  const kept: string[] = [];
  let skipping: "fence" | "record" | null = null;
  for (const line of body.split("\n").map((each) => each.trim())) {
    if (FENCE.test(line)) skipping = skipping === "fence" ? null : "fence";
    else if (skipping === "record" && line === "") skipping = null;
    else if (skipping === null && RECORD.test(line)) skipping = "record";
    else if (skipping === null && line !== "") kept.push(line);
  }
  return kept;
}

/** Whether `line` of a review could be a finding. A row of its table is one only when it says its item is not met. PURE. */
const couldBeFinding = (line: string): boolean => !OPENER.test(line) && !NOT_A_FINDING.test(line) && !(PUT_RIGHT.test(line) && !STILL_THERE.test(line))
  && (!line.startsWith("|") || (UNMET_ROW.test(line) && !EXCUSED.test(line)));

/** `lines` as a markdown quote, cut to {@link QUOTED_FINDING_CHARS} characters with an ellipsis. PURE. */
function quoted(lines: readonly string[]): string {
  const text = lines.map((line) => `> ${line}`).join("\n");
  return text.length > QUOTED_FINDING_CHARS ? `${text.slice(0, QUOTED_FINDING_CHARS - 1)}…` : text;
}

/** The key of the finding `line`. PURE. */
const keyOf = (line: string): string => createHash("sha256").update(matched(line)).digest("hex").slice(0, 16);

/** `line` as it is matched: without its list mark and the reviewer's label, the head and the line numbers it cites, its case and its spacing. PURE. */
const matched = (line: string): string => line.toLowerCase()
  .replace(/^(?:[-*]\s+|\d+\.\s+)?\**(?:prior )?blocker\**:?\**/, "")
  .replace(/\s*[—–-]+\s*still present\.?$/, "")
  .replace(/\.$/, "")
  .replace(/\b[0-9a-f]{7,40}\b/g, "")
  .replace(/:\d+(?:-\d+)?(?:,\s*\d+(?:-\d+)?)*/g, "")
  .replace(/\s+/g, " ")
  .trim();
