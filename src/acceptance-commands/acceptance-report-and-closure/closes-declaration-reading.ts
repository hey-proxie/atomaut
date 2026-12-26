/**
 * Reads a pull request's `Closes` declaration, the rows or tickets it names, and the reports the CI closes check prints from them.
 */
import { CLOSES_FIELD } from "../../project/project-vocabulary.ts";
import { namedTicketClosesReport } from "../../ticket-mode/ticket-source/ticket-references.ts";
import { DEFAULT_KEYWORDS } from "../../plugins/contracts/tracker.ts";
import { type ClosesDeclaration, type ClosesListDeclaration } from "../command-classes-and-declarations.ts";
import type { RecordVerdict } from "./mutation-measured-and-first-flow-records.types.ts";

/**
 * The `Closes: none` form. It needs a reason: `Closes: none` with none is malformed, never folded into the opt-out, the same rule `extractSection` applies to `Acceptance:`.
 */
const CLOSES_NONE_PATTERN = new RegExp(String.raw`\b${CLOSES_FIELD}:\s*none\b([^\n]*)`, "i");

/**
 * A row can be named across repositories as `owner/repo#7`, the form a layer repository's pull request uses. The qualifier is `owner/name` exactly, and nothing else is one: `owner#7`, `owner/#7`, `a/b/c#7` and `owner/repo#` stay malformed.
 */
const REPO_QUALIFIER = String.raw`[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+`;

const CLOSES_REF = String.raw`(?:${REPO_QUALIFIER})?#\d+`;

const CLOSES_LIST_PATTERN = new RegExp(String.raw`\b${CLOSES_FIELD}:?\s*(${CLOSES_REF}(?:\s*(?:,|and)\s*${CLOSES_REF})*)`, "i");

const CLOSES_REF_GLOBAL = new RegExp(String.raw`(?:(${REPO_QUALIFIER}))?#(\d+)`, "g");

/**
 * What follows a list the pattern stopped at, when it holds a `#` the pattern could not read: a reference the author tried and got wrong, which must not be dropped silently. Prose after a comma has no `#` and is left alone.
 */
const CLOSES_UNREAD_TAIL = /^\s*(?:,|and)\s*([A-Za-z0-9_./-]*#\S*)/i;

/**
 * Global, since each `Closes` line is a second, independent match of the same pattern and the walk must never stop at the first.
 */
const CLOSES_LIST_PATTERN_GLOBAL = new RegExp(CLOSES_LIST_PATTERN.source, `${CLOSES_LIST_PATTERN.flags}g`);

const CLOSES_MENTIONED_PATTERN = new RegExp(String.raw`\b${CLOSES_FIELD}\b`, "i");

/**
 * The `closes` report CI runs: a row's declaration, or a ticket's. CI holds no tracker, so it accepts any ticket-shaped name with the tracker's default words. `extractClosesDeclaration` is not changed, since the readers that close GitHub rows must still see a ticket's name as no row.
 * @param body the pull request's body text, or null or undefined when it was not read
 */
export function ciClosesReport(body: string | null | undefined): RecordVerdict {
  const row = closesDeclarationReport(body);
  if (row.ok && !row.line.startsWith("CLOSES: NONE")) return row;
  const ticket = namedTicketClosesReport(body ?? "", DEFAULT_KEYWORDS);
  return ticket === null ? row : { ok: ticket.ok, line: ticket.lines.join(" ") };
}

/**
 * `ok` is false on both MISSING and MALFORMED, since both mean this job cannot tell what the PR closes, and a job that fails on one but not the other invites the vaguer of the two. A row is never inferred from a branch name or a title: a wrong guess closes the wrong issue, and a wrongly closed row is worse than an open one.
 * @param body the pull request's body text, or null or undefined when it was not read
 */
export function closesDeclarationReport(body: string | null | undefined): RecordVerdict {
  const declaration = extractClosesDeclaration(body);
  if (declaration.kind === "missing") return { ok: false, line: "CLOSES: MISSING -- no `Closes #N` or `Closes: none — <reason>` declaration" };
  if (declaration.kind === "malformed") return { ok: false, line: `CLOSES: MALFORMED -- ${declaration.detail}` };
  if (declaration.kind === "none") return { ok: true, line: `CLOSES: NONE -> ${declaration.reason}` };
  return closesListReport(declaration);
}

function closesListReport(declaration: ClosesListDeclaration): RecordVerdict {
  const named = (declaration.references ?? []).map((reference) => `${reference.repo ?? ""}#${reference.number}`);
  return { ok: true, line: declaration.references ? `CLOSES: ${named.join(", ")}` : `CLOSES: #${declaration.numbers.join(", #")}` };
}

/**
 * Pure. Never infers a row from anything but the words the author wrote. A `Closes` that is present but unreadable is malformed, not missing, since a check that cannot tell "wrote something wrong" from "wrote nothing" cannot tell an author who tried from one who never noticed the field.
 * @param body the pull request's body text, or null or undefined when it was not read
 */
// eslint-disable-next-line unicorn/prefer-default-parameters -- null is a value callers pass, and a default parameter would leave it as null rather than reading it as ""
export function extractClosesDeclaration(body: string | null | undefined): ClosesDeclaration {
  const text = body ?? "";
  const noneMatch = CLOSES_NONE_PATTERN.exec(text);
  if (noneMatch) return noneDeclarationOf(noneMatch);
  const listMatches = text.matchAll(CLOSES_LIST_PATTERN_GLOBAL).toArray();
  if (listMatches.length > 0) return listedClosesDeclaration(text, listMatches);
  if (CLOSES_MENTIONED_PATTERN.test(text)) return { kind: "malformed", detail: "mentions \"Closes\" but names no `#<number>` and no `none — <reason>` opt-out" };
  return { kind: "missing" };
}

function noneDeclarationOf(noneMatch: RegExpExecArray): ClosesDeclaration {
  const reason = noneMatch[1].replace(/^[\s:—-]+/, "").trim();
  return reason.length > 0 ? { kind: "none", reason } : { kind: "malformed", detail: "`Closes: none` names no reason" };
}

/**
 * The declaration of a body that names rows. `references` appears only when a repository was named, so a body of bare rows returns exactly what it always did.
 * @param text the pull request's body text
 * @param listMatches every `Closes` match in the text
 */
function listedClosesDeclaration(text: string, listMatches: RegExpExecArray[]): ClosesDeclaration {
  const unread = listMatches.map((match) => CLOSES_UNREAD_TAIL.exec(text.slice(match.index + match[0].length))?.[1]);
  const first = unread.find((token) => token !== undefined);
  if (first !== undefined) return { kind: "malformed", detail: `\`${first}\` is not a row reference: write \`#<number>\` or \`owner/repo#<number>\`` };
  const references = listMatches.flatMap((match) =>
    match[1].matchAll(CLOSES_REF_GLOBAL).map((m) => ({ repo: m[1] ?? null, number: Number(m[2]) })).toArray());
  const numbers = references.map((reference) => reference.number);
  return references.some((reference) => reference.repo !== null) ? { kind: "closes", numbers, references } : { kind: "closes", numbers };
}
