// @ts-check
/**
 * The consumer-declaration direction of the closes check: whether the consumer files that a pull request's `Consumer-declaration:` lines name
 * hold the value those lines declare. Each file is read through the code host, and each line that does not hold is named.
 */
import { closesReferences } from "../acceptance-commands/acceptance-report-and-closure.ts";
import { parseConsumerDeclarations, valueAtKey, doesValueMatch, CONSUMER_DECLARATION_KEYWORD } from "../project/consumer-declaration.ts";
import type { ConsumerDeclaration, ConsumerDeclarationError } from "../project/consumer-declaration.types.ts";
import { gh, lookup } from "../merge-guard/lookups.ts";
import { rows } from "../plugins/rows.ts";

/** One file of a consumer repository's default branch: its text, or `null` when it could not be READ (missing, unreadable, or the call failed). */
export type ConsumerFileReader = (repo: string, path: string) => string | null;
export type ConsumerDeclarationReport =
  | { ok: true, note: string | null }
  | { ok: false, reasons: string[] };

/**
 * The fourth direction end to end: the acceptance text is asked of `readText` (null when the source could not be resolved, which is reported and
 * not read as "no declaration"), and no consumer file is asked for unless a declaration line exists and a row is closed.
 * @param declaration the Closes declaration the body wrote
 * @param readText reads the acceptance text, with the line that names its source
 * @param read the reader of a consumer file, `null` when it could not be read
 */
export function consumerDeclarationStep(declaration: import("../acceptance-commands/command-classes-and-declarations.ts").ClosesDeclaration, readText: () => { text: string | null; named: string; }, read: ConsumerFileReader = lookupConsumerFile): { exit: 0 | 1; lines: string[]; } | null {
  const { text, named } = readText();
  if (text === null) return { exit: 0, lines: [`CLOSES MISMATCH: skipped the consumer-declaration comparison -- ${named}, which the acceptance job's own report refuses`] };
  return consumerDeclarationVerdict(consumerDeclarationReport(declaration, text, read));
}

/**
 * Pure. What the fourth direction prints and exits with: a refusal exits 1 and names both ways out; `null` when nothing was declared.
 * @param report the fourth direction's report
 */
export function consumerDeclarationVerdict(report: ConsumerDeclarationReport): { exit: 0 | 1; lines: string[]; } | null {
  if (report.ok) return report.note === null ? null : { exit: 0, lines: [`CLOSES MISMATCH: consumer declaration ok -- ${report.note}`] };
  return { exit: 1, lines: [
    "CLOSES MISMATCH: REFUSED -- this PR says a consumer's declaration must carry a value and closes a row while it does not (class closed-on-merge-not-outcome):",
    ...report.reasons.map((reason) => `  ${reason}`),
    "  Either (a) write `Closes: none -- <reason>`: the directing row then stays open and the consumer's switch row closes it; or (b) land the consumer's declaration first.",
  ] };
}

/**
 * Pure, over an injected reader. A pull request with `Consumer-declaration:` lines (`consumer-declaration.ts`) that closes a row is refused while any
 * `<key>` of the named file, on the consumer's default branch, is not `<value>`. The message names the file, the key, what it holds now (or that it is
 * absent), and the two ways out. EVERY way of not knowing is a refusal that names it: a file that cannot be read, JSON that does not parse, a line
 * that does not fit the grammar. `Closes: none -- <reason>` closes nothing, so nothing is asked of the consumer (the directing row stays open and the
 * consumer's own switch row closes it); the malformed lines are still named. Each distinct file is read once.
 *
 * `declaration` is the BODY's: GitHub acts on it at merge. `acceptanceText` is the file the pull request adds, as `acceptanceSourceOf` resolves it.
 * @param declaration the Closes declaration the body wrote
 * @param acceptanceText the text of the acceptance file the pull request adds
 * @param read the reader of a consumer file on its default branch
 */
export function consumerDeclarationReport(declaration: import("../acceptance-commands/command-classes-and-declarations.ts").ClosesDeclaration, acceptanceText: string, read: ConsumerFileReader): ConsumerDeclarationReport {
  const { declarations, errors } = parseConsumerDeclarations(acceptanceText);
  if (declarations.length === 0 && errors.length === 0) return { ok: true, note: null };
  const closes = declaration.kind === "closes" ? closesReferences(declaration) : [];
  if (closes.length === 0) return noRowClosedReport(declarations.length, errors);
  return declarationsReport(declarations, errors, read);
}

function noRowClosedReport(declarationCount: number, errors: ConsumerDeclarationError[]): ConsumerDeclarationReport {
  return { ok: true, note: `${declarationCount} ${CONSUMER_DECLARATION_KEYWORD} line(s), and this PR closes no row, so no consumer file was read`
    + (errors.length > 0 ? `; NOT READ as declarations: ${errors.map(unreadLine).join("; ")}` : "") };
}

function declarationsReport(declarations: ConsumerDeclaration[], errors: ConsumerDeclarationError[], read: ConsumerFileReader): ConsumerDeclarationReport {
  const readFile = readEachFileOnce(read);
  const reasons = errors.map(unreadLine);
  for (const wanted of declarations) {
    const reason = reasonOfLine(wanted, readFile(wanted.repo, wanted.path));
    if (reason !== null) reasons.push(reason);
  }
  if (reasons.length === 0) return { ok: true, note: `${declarations.length} ${CONSUMER_DECLARATION_KEYWORD} line(s) hold in the consumer's default branch` };
  return { ok: false, reasons };
}

function reasonOfLine(wanted: ConsumerDeclaration, text: string | null): string | null {
  const at = `${wanted.repo}:${wanted.path}`;
  if (text === null) return `line ${wanted.line}: could not READ ${at} from ${wanted.repo}'s default branch, so \`${wanted.key}\` cannot be shown to be \`${wanted.value}\``;
  const json = readJson(text);
  if (!json.parsed) return `line ${wanted.line}: ${at} is not JSON, so \`${wanted.key}\` cannot be shown to be \`${wanted.value}\``;
  const got = valueAtKey(json.value, wanted.key);
  if (!got.found) return `line ${wanted.line}: ${at} has no \`${wanted.key}\` (absent) and must hold \`${wanted.value}\``;
  if (!doesValueMatch(got.value, wanted.value)) return `line ${wanted.line}: ${at} holds \`${wanted.key}\` = ${JSON.stringify(got.value)} and must hold \`${wanted.value}\``;
  return null;
}

function readJson(text: string): { parsed: true, value: unknown } | { parsed: false } {
  try {
    return { parsed: true, value: JSON.parse(text) };
  } catch {
    return { parsed: false };
  }
}

function unreadLine(error: ConsumerDeclarationError): string {
  return `line ${error.line} \`${error.text}\` is not a ${CONSUMER_DECLARATION_KEYWORD} line: ${error.reason}`;
}

function readEachFileOnce(read: ConsumerFileReader): ConsumerFileReader {
  const files = new Map<string, string | null>();
  return (repo, path) => {
    const id = `${repo}:${path}`;
    if (!files.has(id)) files.set(id, read(repo, path));
    return files.get(id) as string | null;
  };
}

/**
 * THE ONE FILE READ THIS DIRECTION ADDS (agent-org#873, `ceo` ruling on agent-org#838): ONE file of the consumer's default branch, with no `ref` so GitHub answers from
 * the default branch, raw. It is the code host's `consumerFileTextOf` now (A11-160, step 9); it is not a fifth ticket operation (ADR 0046 decision 3). The parser's
 * closed character set for `repo` and `path` is what lets them into the address. `ref` (agent-org#839) is a validated commit oid naming the commit a merge left, so the detector reads the file as it was then; absent is the default branch. `null` on any
 * failure: "could not read" is never "read, and it held it".
 * @param repo the repository the file is read from
 * @param path the file's path in that repository
 * @param ref the commit to read the file at, when given
 */
export function lookupConsumerFile(repo: string, path: string, ref?: string): string | null {
  return lookup(() => rows().consumerFileTextOf({ repo, path, ...(ref === undefined ? {} : { ref }), run: gh }));
}
