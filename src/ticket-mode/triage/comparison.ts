// @ts-check
/**
 * A triage run held against a sorting done by hand (HEY-675): counts, agreement, and every serious note whose verdict differs or that the run would close. PURE. It names notes by title and verdict only.
 */
import { VERDICTS } from "./answers.ts";
import type { Compared, HandSorting } from "./comparison.types.ts";
import { isSerious, titleOf } from "./notes.ts";
import type { Checked, Note, TriageResult, VerdictKind } from "./triage.types.ts";

/** The word the sorting by hand used for each verdict. */
const HAND_WORDS: Readonly<Record<VerdictKind, string>> = { fixed: "FIXED", duplicate: "DUPLICATE", "out-of-date": "OBSOLETE", file: "FILE", small: "SMALL", unsure: "UNSURE" };

const evidenceOf = ({ refused, proof, claimed, secondLook, duplicateOf, settledBy }: Checked): string => {
  const said = [
    proof === undefined ? "" : `proof: ${"pull" in proof ? proof.pull : `${proof.repository} ${proof.path}:${proof.line}`}`,
    refused === undefined ? "" : `judge said ${claimed}, refused: ${refused}`,
    secondLook === undefined ? "" : `second look ${secondLook.answer}: ${secondLook.reason}`,
    duplicateOf === undefined ? "" : `duplicate of ${duplicateOf}`,
    settledBy === undefined ? "" : `would be settled by ${settledBy}`,
  ];
  return said.filter((each) => each !== "").join("; ");
};

const cell = (text: string): string => text.replaceAll("|", String.raw`\|`).replaceAll("\n", " ");

const table = (head: readonly string[], rows: readonly (readonly string[])[]): string =>
  [head, head.map(() => "---"), ...rows].map((row) => `| ${row.map(cell).join(" | ")} |`).join("\n");

const countOf = (words: readonly (string | undefined)[], word: string): string => String(words.filter((each) => each === word).length);

const agreement = (rows: readonly Compared[]): string => `${rows.filter(({ ours, theirs }) => ours === theirs).length} of ${rows.length}`;

const rowOf = ({ note, verdict, ours, theirs }: Compared): string[] => [note.id.split(":", 2)[1] ?? note.id, titleOf(note), note.severity ?? "unmarked", ours, theirs, verdict === undefined ? "" : evidenceOf(verdict)];

const NOTE_COLUMNS = ["From", "Title", "Severity", "Triage", "By hand", "Triage's evidence"];

/**
 * The comparison in markdown.
 * @param notes the notes both sides judged
 * @param result the run
 * @param hand the verdicts and ticket count of the sorting by hand
 */
export function comparison(notes: readonly Note[], result: TriageResult, hand: HandSorting): string {
  const rows = comparedNotes(notes, result, hand);
  const serious = rows.filter(({ note }) => isSerious(note));
  return [
    ...summaryOf(rows, result, hand),
    ...notesSection("Serious notes triage would close", serious.filter(({ note }) => result.closing.includes(note.id))),
    ...notesSection("Serious notes with another verdict", serious.filter(({ ours, theirs }) => ours !== theirs)),
    ...ticketsSection(result),
    ...(result.failures.length === 0 ? [] : ["## Failures", result.failures.join("\n")]),
  ].join("\n\n");
}

/** The counts, agreement and cost of `rows` and the serious ones, with `usd`, `readerTokens`, `groups` and `refused` of the run, and the hand's `tickets`. */
function summaryOf(rows: readonly Compared[], { usd, readerTokens, groups, refused }: TriageResult, { tickets }: HandSorting): string[] {
  const serious = rows.filter(({ note }) => isSerious(note));
  const counts = VERDICTS.map((verdict) => [verdict, countOf(rows.map(({ ours }) => ours), HAND_WORDS[verdict]), countOf(rows.map(({ theirs }) => theirs), HAND_WORDS[verdict])]);
  return [
    `Notes: ${rows.length}, serious: ${serious.length}. Cost: $${usd.toFixed(2)}, second reader: ${readerTokens ?? "unknown"} tokens.`,
    table(["Verdict", "Triage", "By hand"], counts),
    `Same verdict: ${agreement(rows)} notes, ${agreement(serious)} serious ones. Tickets: triage ${groups.length} (${refused.length} groups refused), by hand ${tickets}.`,
  ];
}

/**
 * Each note beside both verdicts.
 * @param notes the notes both sides judged
 * @param result the run
 * @param hand the sorting by hand
 */
function comparedNotes(notes: readonly Note[], result: TriageResult, hand: HandSorting): Compared[] {
  const ours = new Map(result.verdicts.map((each) => [each.id, each]));
  return notes.map((note) => {
    const verdict = ours.get(note.id);
    return { note, verdict, ours: verdict === undefined ? "NOT JUDGED" : HAND_WORDS[verdict.verdict], theirs: hand.verdicts.get(note.id) ?? "NONE" };
  });
}

const notesSection = (heading: string, rows: readonly Compared[]): string[] => [`## ${heading} (${rows.length})`, table(NOTE_COLUMNS, rows.map(rowOf))];

const ticketsSection = ({ groups }: TriageResult): string[] => [
  "## Tickets triage would file",
  table(["Title", "Repository", "Notes", "Serves the goal"], groups.map(({ title, repository, ids, servesGoal }) => [title, repository, String(ids.length), servesGoal ? "yes" : "no"])),
];
