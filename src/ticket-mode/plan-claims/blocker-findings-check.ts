// @ts-check
/** This file reads no file: texts in, texts out. */
import { SIBLINGS_HEADING } from "../sibling-results/plan-answer.ts";
import type { FindingsGiven, FindingsMiss, GivenRowCandidate, MissedTicket, RetriedFile } from "./blocker-findings-check.types.ts";
import { FINDINGS_HEADING, findingsSection, unnamedIn } from "./plan-stamp.ts";

/**
 * What the plan files (the texts of every `.md` file in the plan's folder) miss of `given`, the pull requests whose findings the planner was given, or null when nothing is missing. A plan given none is
 * not asked for the section. The section may be in any one file, and a pull request named in any file counts. PURE.
 * The board's settle step (`pool-settle.ts`) and the planner's Stop hook (`hook.ts`) both run this check, so the planner is held to the rule the board applies and can fix a miss in its own session. The list checked is the one the planning brief prints (`findings-given.json` is written from the same array), so they cannot disagree.
 * @param plans the texts of the plan's `.md` files, one for each file in the plan's folder
 * @param given the addresses of the pull requests whose findings the planner was given
 */
export function findingsMiss(plans: readonly string[], given: readonly string[]): FindingsMiss | null {
  if (given.length === 0) return null;
  if (plans.every((plan) => findingsSection(plan) === null)) return { missing: given, noSection: true };
  const missing = given.filter((url) => plans.every((plan) => unnamedIn(plan, [url]).length > 0));
  return missing.length === 0 ? null : { missing, noSection: false };
}

/**
 * The reason the board refuses a plan that missed pull requests. `retried` are the addresses the one automatic retry named (`findings-retried.json`): when there are any, the reason says that retry was
 * made and the plan still misses them, so the card tells the person the planner was already asked once. PURE.
 * @param miss what the plan misses, as {@link findingsMiss} gives it
 * @param miss.missing the addresses the plan does not name
 * @param miss.noSection whether the plan has no findings section at all
 * @param given the addresses the planner was given the findings of
 * @param retried the addresses the one automatic retry named, none when no retry was made
 */
export function findingsRefusal({ missing, noSection }: FindingsMiss, given: readonly string[], retried: readonly string[] = []): string {
  const why = noSection
    ? `the plan has no "${FINDINGS_HEADING}" section, though it was given what its blockers' pull requests found (${given.join(", ")}): it must say how each applies or why it does not`
    : `the plan's "${FINDINGS_HEADING}" section does not name ${missing.join(", ")}: it must say how each pull request's findings apply or why they do not`;
  return retried.length === 0 ? why : `${why}. One automatic retry was made, naming ${retried.join(", ")}, and the plan still misses ${missing.join(", ")}`;
}

/** The line a bullet of the section is written as, with `url` the address exactly as the check reads it. */
const bullet = (url: string): string => `- ${url}: <how this pull request's findings apply to this ticket, or why they do not>`;

/**
 * What the Stop hook says to the planner whose plan missed pull requests: each ticket's missing addresses and the form of the line to add, where the plan's folder is, that this is the one automatic retry
 * and that the outcome file is written again last. `misses` are the tickets that missed, each with its plan's folder. PURE.
 * @param misses the tickets that missed, each with its key, its plan's folder and the addresses it misses
 * @param outcome the path of the outcome file the planner writes again
 */
export function retryAsk(misses: readonly MissedTicket[], outcome: string): string {
  const blockers = misses.filter(({ missing }) => missing.length > 0);
  const asks = [...(blockers.length === 0 ? [] : [blockersAsk(blockers)]), ...misses.flatMap(siblingsAsk)];
  return `${asks.join("\n\n")}\n\nThen write ${outcome} again as the last thing you do. This is the one automatic retry: a plan that still misses one goes to a person.`;
}

/** What to add, in the plan of ticket `key` in `planDir`, for the sibling leftovers it did not answer, as `siblings` says. PURE. */
const siblingsAsk = ({ key, planDir, siblings }: MissedTicket): string[] =>
  (siblings === undefined ? [] : [`${key} (plan in ${planDir}): ${siblings}. Add the section \`${SIBLINGS_HEADING}\` before \`## Paths\`, naming which listed leftovers could have this ticket's cause and whether one cause explains more than the ticket asks for, or a line \`None is related: <reason>\`.`]);

function blockersAsk(misses: readonly MissedTicket[]): string {
  const where = misses.map(({ key, planDir, missing }) => `${key} (plan in ${planDir}) misses ${missing.join(", ")}`).join("; ");
  const forms = misses.map(({ key, missing }) => `${misses.length === 1 ? "" : `For ${key}:\n`}${lineForm(missing)}`).join("\n\n");
  return `the plan's "${FINDINGS_HEADING}" section is missing a blocker pull request: ${where}. Add one line for each, written exactly as shown (the address as given, then how its findings apply to the ticket or why they do not), under a `
    + `${FINDINGS_HEADING} section before \`## Paths\`, in the plan file in its folder:\n\n${forms}`;
}

/** The exact form the check accepts, as a fenced block holding one bullet for each of `urls`: the section, its heading, and a line for each pull request. PURE. */
export function lineForm(urls: readonly string[]): string {
  return `\`\`\`markdown\n${FINDINGS_HEADING}\n\n${urls.map(bullet).join("\n")}\n\`\`\``;
}

const isStrings = (value: unknown): value is string[] => Array.isArray(value) && value.every((item) => typeof item === "string");

const givenRowsOf = (parsed: unknown): FindingsGiven | null => {
  if (!Array.isArray(parsed)) return null;
  const rows = parsed.map((row: GivenRowCandidate | null) => (typeof row?.key === "string" && typeof row.planDir === "string" && isStrings(row.urls)
    ? { key: row.key, planDir: row.planDir, urls: row.urls, ...(isStrings(row.siblings) && { siblings: row.siblings }) } : null));
  return rows.every((row) => row !== null) ? rows : null;
};

/**
 * The text of `findings-given.json` as a list, or null when it is not one. PURE.
 * @param text the contents of `findings-given.json`
 */
export function parseFindingsGiven(text: string): FindingsGiven | null {
  try {
    return givenRowsOf(JSON.parse(text));
  } catch {
    return null;
  }
}

/**
 * The text of `findings-retried.json` as the addresses each ticket was asked for, or an empty record when it is not one. PURE.
 * @param text the contents of `findings-retried.json`
 */
export function retriedUrls(text: string): Readonly<Record<string, readonly string[]>> {
  try {
    const { missing = {} } = JSON.parse(text) as RetriedFile;
    return Object.fromEntries(Object.entries(missing).filter((pair): pair is [string, string[]] => isStrings(pair[1])));
  } catch {
    return {};
  }
}
