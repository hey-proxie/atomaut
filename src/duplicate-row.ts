import type { DecisionDependencies, Question } from "./decisions/decision-provider.types.ts";
import { decide, decisionLogPathFrom, decisionSwitchesPath, readSwitches, recordOutcome } from "./decisions/decision-provider.ts";
import { printDiagnostic, processState } from "./routes/triage-provider.ts";
import { readFileSync } from "node:fs";
import { DUPLICATE_SIMILARITY, doesNameDifferRepos, similarity, wordsOf } from "./board/board-truth-audit.ts";
import { rows } from "./plugins/rows.ts";
import type { RowsRun } from "./plugins/contracts/code-host-rows.ts";
import { extractRegionSection, regionPathsFromBody } from "./specs/region-paths.ts";

export const DISTINCT_FROM_FLAG = "--distinct-from=";
/** At most this many candidates are asked about: each costs three questions and a row read. */
export const MAX_CANDIDATES = 5;
/** Title words in common, over all words, at or above which an open row is a candidate. Never above the audit's own bar, so every twin the audit would name is asked about. It is the audit's own measure, imported and never copied. */
export const CANDIDATE_OVERLAP = Math.min(0.5, DUPLICATE_SIMILARITY);
const MAX_REGION_PATHS = 12;
const USE = "duplicate-row";

const YES_NO = Object.freeze({ yes: "It is.", no: "It is not, or this cannot be told from the titles and Regions given." });
const QUESTIONS: Readonly<Record<"sameChange" | "sameDefect" | "supersedes", Question>> = Object.freeze({
  sameChange: { type: "choice", instructions: "State holds `incoming`, a row about to be filed, and `existing`, an open row, each with a title and the files its Region names. Would doing the existing row make the incoming one unnecessary, because both ask for the same change?", criteria: YES_NO, fallback: "no" },
  sameDefect: { type: "choice", instructions: "State holds `incoming`, a row about to be filed, and `existing`, an open row, each with a title and the files its Region names. Do they describe the same defect, however differently worded?", criteria: YES_NO, fallback: "no" },
  supersedes: { type: "choice", instructions: "State holds `incoming`, a row about to be filed, and `existing`, an open row, each with a title and the files its Region names. Does one of them contain the other's work, so that finishing the larger one finishes both?", criteria: YES_NO, fallback: "no" },
});

type RowRef = { number: number; title: string };
export type Verdict = { sameChange: boolean; sameDefect: boolean; supersedes: boolean };
export type DuplicateCheck = { refusal: string | null; warnings: string[] };
type CandidateVerdict = { candidate: RowRef & { overlap: number }; verdict: Verdict };
export type DuplicateInput = {
  argv: string[];
  title: string;
  /** The body being filed: its Region is half of every pair's state. */
  body: string;
  repo: string;
  /** The caller's own `gh`, handed on to the code host's reads; absent, the code host runs `gh` itself. */
  run?: RowsRun;
  host: DecisionDependencies["host"];
  /** Where the project's `decisions.json` and the decision log are; absent means no switches file and no log. */
  projectDir?: string;
  ledgerPath?: string;
  deps?: Omit<DecisionDependencies, "host" | "id" | "logPath" | "switchesPath">;
};

const numberOf = (text: string): number | null => (/^#?(\d+)$/.test(text.trim()) ? Number(text.trim().replace(/^#/, "")) : null);

/**
 * The `Distinct-from:` lines that record on the new row which open rows its filer said it is not a copy of.
 * @param body the body being filed
 * @param argv the command's arguments, which may carry `--distinct-from=`
 */
export function appendDistinctFrom(body: string, argv: string[]): string {
  const { numbers } = distinctFromOf(argv);
  if (numbers.length === 0) return body;
  return `${body.replace(/\s+$/, "")}\n\n${[...new Set(numbers)].map((n) => `Distinct-from: #${n}`).join("\n")}\n`;
}

/**
 * Every `--distinct-from=<n>` value given, as row numbers; a value that is not one is in `bad`.
 * @param argv the command's arguments
 */
export function distinctFromOf(argv: string[]): { numbers: number[]; bad: string[] } {
  const values = argv.filter((arg) => arg.startsWith(DISTINCT_FROM_FLAG)).map((arg) => arg.slice(DISTINCT_FROM_FLAG.length));
  return { numbers: values.flatMap((v) => numberOf(v) ?? []), bad: values.filter((v) => numberOf(v) === null) };
}

const regionOf = (body: string): string[] => regionPathsFromBody(extractRegionSection(body) ?? "").slice(0, MAX_REGION_PATHS);

const yes = (answer: { value: string | number } | undefined): boolean => answer?.value === "yes";
const pairId = (title: string, number: number): string => `${title.trim().toLowerCase().replace(/\s+/g, " ")} -> #${number}`;

const refusalText = ({ title, found, verdict, repo }: { title: string; found: RowRef; verdict: Verdict; repo: string; }): string => {
  const what = verdict.sameChange && verdict.sameDefect ? "the same change and the same defect" : verdict.sameChange ? "the same change" : "the same defect";
  return `row-file: REFUSING to file -- the decision provider reads this row as ${what} as the open row #${found.number} ("${found.title}") in ${repo}. `
    + `If #${found.number} is the row you meant, work it there. If this is a different row, say so on the filing: pass \`${DISTINCT_FROM_FLAG}${found.number}\`, `
    + `which is recorded on the new row as \`Distinct-from: #${found.number}\` ("${title.trim()}"). Nothing was filed (#4634).`;
};

const supersedeWarning = (found: RowRef): string => `row-file: warning -- the decision provider reads this row and the open row #${found.number} ("${found.title}") as one containing the other's work (#4634).`;

/** The outcome label a later filing carries into the decision log, so a false positive is countable. */
const FOLLOWED = "distinct-from-followed";
const REFUSED = "refused";

/**
 * `refusal` is null when the filing may go on, which is also the answer whenever the provider did not say `yes` above its floor: the caller then runs the
 * exact-title rule as it always did. A `--distinct-from=<n>` takes row n out of the candidates (the filer has said it is not a copy) and is recorded in the decision log as followed.
 * @param input the new row's title, body, repo and arguments, with the provider's dependencies
 */
export async function duplicateRowCheck(input: DuplicateInput): Promise<DuplicateCheck> {
  const { numbers, bad } = distinctFromOf(input.argv);
  if (bad.length > 0) return { refusal: `row-file: REFUSING to file -- \`${DISTINCT_FROM_FLAG}${bad[0]}\` is not a row number. Nothing was filed (#4634).`, warnings: [] };
  if (numbers.length > 0) recordFollowed(input, numbers);
  if (!askedAtAll(input)) return { refusal: null, warnings: [] };
  const open = openRows(input.repo, input.run);
  if (open === null) return { refusal: null, warnings: [] };
  const verdicts = await Promise.all(candidatesFor(input.title, open, { skip: numbers }).map(async (candidate) => ({ candidate, verdict: await askPair(input, candidate) })));
  return refusalFromVerdicts(input, verdicts);
}

function refusalFromVerdicts(input: DuplicateInput, verdicts: CandidateVerdict[]): DuplicateCheck {
  const same = verdicts.find(({ verdict }) => verdict.sameChange || verdict.sameDefect);
  const warnings = verdicts.filter(({ verdict }) => verdict.supersedes && !verdict.sameChange && !verdict.sameDefect).map(({ candidate }) => supersedeWarning(candidate));
  if (same === undefined) return { refusal: null, warnings };
  recordOutcome(USE, pairId(input.title, same.candidate.number), { outcome: REFUSED, deps: { ...input.deps, ...(input.ledgerPath === undefined ? {} : { logPath: decisionLogPathFrom(input.ledgerPath) }) } });
  return { refusal: refusalText({ title: input.title, found: same.candidate, verdict: same.verdict, repo: input.repo }), warnings };
}

/**
 * A filing that carries `--distinct-from` answers the refusal; the log hears that it followed, for every pair the provider was configured to be asked about.
 * @param input the filing being checked
 * @param numbers the row numbers it names with `--distinct-from`
 */
function recordFollowed(input: DuplicateInput, numbers: readonly number[]): void {
  if (input.host.triage?.provider !== "jev" || input.ledgerPath === undefined) return;
  for (const n of numbers) recordOutcome(USE, pairId(input.title, n), { outcome: FOLLOWED, deps: { ...input.deps, logPath: decisionLogPathFrom(input.ledgerPath) } });
}

/**
 * Whether this use would be asked at all: a provider declared AND the use switched on. Checked first so a host that has not opted in reads no row and runs no `gh`.
 * @param input the filing being checked
 * @param input.host the host's config, which declares the triage provider
 * @param input.projectDir the project directory, where the switches file is
 * @param input.deps the injected dependencies, when a test gives them
 */
function askedAtAll({ host, projectDir, deps }: DuplicateInput): boolean {
  if (host.triage?.provider !== "jev") return false;
  const switches = deps?.switches ?? (projectDir === undefined ? {} : readSwitches(decisionSwitchesPath(projectDir), { diagnostic: deps?.diagnostic ?? printDiagnostic, state: deps?.state ?? processState, read: deps?.read ?? readFileSync }));
  return switches[USE] === true;
}

/**
 * The provider only classifies: it never files, merges or approves anything, and this module turns its answer into a refusal or a warning line. The state holds both titles and both Region lists, never a body.
 * @param input the filing being checked
 * @param candidate the open row being asked about, with its title overlap
 */
async function askPair(input: DuplicateInput, candidate: RowRef & { overlap: number }): Promise<Verdict> {
  const { title, host, projectDir, ledgerPath, deps } = input;
  const decision = await decide(USE, { state: pairStateOf(input, candidate), questions: QUESTIONS, deps: {
    ...deps, host, id: pairId(title, candidate.number),
    ...(projectDir === undefined ? {} : { switchesPath: decisionSwitchesPath(projectDir) }),
    ...(ledgerPath === undefined ? {} : { logPath: decisionLogPathFrom(ledgerPath) }),
  } });
  return { sameChange: yes(decision.answers.sameChange), sameDefect: yes(decision.answers.sameDefect), supersedes: yes(decision.answers.supersedes) };
}

function pairStateOf(input: DuplicateInput, candidate: RowRef & { overlap: number }) {
  return {
    incoming: { title: input.title, region: regionOf(input.body) },
    existing: { title: candidate.title, region: regionOf(bodyOf(candidate.number, input.repo, input.run)) },
    titleOverlap: Math.round(candidate.overlap * 100) / 100,
  };
}

/**
 * The body of an open row, or empty when it cannot be read: a body that cannot be read gives an empty Region, not a reason to stop asking about the titles.
 * @param number the open row's number
 * @param repo the repository the row is in
 * @param run the caller's own `gh`, when it gave one
 */
function bodyOf(number: number, repo: string, run: RowsRun | undefined): string {
  try {
    return rows().rowBodyIn({ repo, number, run });
  } catch {
    return "";
  }
}

/**
 * The open rows of the repository, or null when the board cannot be read: an unreadable board asks nobody, and the exact-title rule still runs and says so itself when it cannot read either.
 * @param repo the repository whose open rows are listed
 * @param run the caller's own `gh`, when it gave one
 */
function openRows(repo: string, run: RowsRun | undefined): RowRef[] | null {
  try {
    return (rows().openRestListingOf({ repo, kind: "issues", run }) as RowRef[]).filter((r) => Number.isInteger(r.number) && typeof r.title === "string");
  } catch {
    return null;
  }
}

/**
 * The open rows worth asking about, most alike first: code chooses them, and the provider never sees a row code did not.
 * @param title the new row's title
 * @param open the open rows to choose from
 * @param given the options
 * @param given.skip the row numbers never to ask about
 */
export function candidatesFor(title: string, open: readonly RowRef[], { skip = [] }: { skip?: readonly number[] } = {}): (RowRef & { overlap: number })[] {
  const wanted = wordsOf(title);
  return open
    .filter((row) => !skip.includes(row.number) && !doesNameDifferRepos({ number: 0, title }, { number: row.number, title: row.title }))
    .map((row) => ({ ...row, overlap: similarity(wanted, wordsOf(row.title)) }))
    .filter((row) => wanted.size > 0 && row.overlap >= CANDIDATE_OVERLAP)
    .sort((a, b) => b.overlap - a.overlap || a.number - b.number)
    .slice(0, MAX_CANDIDATES);
}
