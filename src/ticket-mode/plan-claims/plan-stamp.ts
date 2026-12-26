// @ts-check
import { descriptionHash } from "../ticket-source/ticket-read.ts";
import type { PlanStamp } from "./plan-stamp.types.ts";

/** The heading of the stamp's section. */
export const STAMP_HEADING = "## Planned against";
/** The heading of the plan's section on what its ticket's blockers found, and the one the stamp is written before. */
export const FINDINGS_HEADING = "## What the blockers found";
const PATHS_HEADING = /^##\s+Paths\s*$/m;

const UPDATED = "Ticket updated: ";
const HASH = "Description sha256: ";
const FILES = "Files attached with this plan: ";
const NO_UPDATED = "unknown";
const TICKET_READ = "Ticket read: ";
const TOLD = "Moved files told of: ";

/**
 * A description quoted line by line so no heading in it reads as the plan's own (`parsePaths` would take a `## Paths` heading inside it). PURE.
 *
 * @param text the description to quote
 */
const quote = (text: string): string => text.split("\n").map((line) => (line === "" ? ">" : `> ${line}`)).join("\n");

/**
 * The text `quote` was made from. PURE.
 *
 * @param lines the quoted lines
 */
const unquote = (lines: readonly string[]): string => lines.map((line) => (line.startsWith("> ") ? line.slice(2) : line.replace(/^>/, ""))).join("\n");

/**
 * The plan with `stamp` written into it just before its `## Paths` section, or at the end when it has none. A stamp it already holds is replaced. The planner's own sections are left as they are. PURE.
 * The board writes the stamp, not the planner, so the hash is exact: an agent copying a 64-character hash is not reliable, and the board has the planning run's own read.
 *
 * @param plan the plan's text
 * @param stamp the stamp to write into it
 */
export function stampedPlan(plan: string, stamp: PlanStamp): string {
  const clean = withoutStamp(plan);
  const paths = PATHS_HEADING.exec(clean);
  const at = paths === null ? clean.length : paths.index;
  const before = clean.slice(0, at).replace(/\s*$/, "");
  const after = clean.slice(at);
  return `${before}${before === "" ? "" : "\n\n"}${stampText(stamp)}${after === "" ? "" : `\n${after}`}`;
}

/**
 * The plan with its stamp section taken out, so stamping twice leaves one. PURE.
 *
 * @param plan the plan's text
 */
function withoutStamp(plan: string): string {
  const lines = plan.split("\n");
  const start = lines.findIndex((line) => line.trim() === STAMP_HEADING);
  if (start === -1) return plan;
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((line) => /^#{1,6}\s/.test(line));
  return [...lines.slice(0, start), ...(end === -1 ? [] : rest.slice(end))].join("\n");
}

/** `names` as a list of code spans, which {@link listedIn} reads back. PURE. */
const backticked = (names: readonly string[]): string => names.map((name) => `\`${name}\``).join(", ");

/** The code spans of the line of the stamp's `section` that starts with `label`, or none. PURE. */
const listedIn = (section: readonly string[], label: string): string[] => (fieldOf(section, label) ?? "").matchAll(/`([^`]+)`/g).map((match) => match[1]).toArray();

/**
 * The stamp's section, as markdown. PURE.
 *
 * @param stamp the stamp to write
 * @param stamp.updatedAt when the ticket was last updated, or null when unknown
 * @param stamp.hash the sha256 of the ticket's description as planned
 * @param stamp.files the names of the files attached with the plan
 * @param stamp.description the description as planned
 * @param stamp.ticketRead when the board read that description, when known
 * @param stamp.told the moved paths the planner was told of
 */
export function stampText({ updatedAt, hash, files, description, ticketRead, told = [] }: PlanStamp): string {
  return `${STAMP_HEADING}

- ${UPDATED}${updatedAt ?? NO_UPDATED}
- ${HASH}${hash}
- ${FILES}${backticked(files)}${movedLines(ticketRead, told)}

<details>
<summary>The description as planned</summary>

${quote(description.replaceAll('\r\n', "\n"))}

</details>
`;
}

/** The stamp's lines on moved files: when the ticket was read (`ticketRead`) and the moves the planner was `told` of, each left out when there is none. PURE. */
function movedLines(ticketRead: string | undefined, told: readonly string[]): string {
  const readLine = ticketRead === undefined ? "" : `\n- ${TICKET_READ}${ticketRead}`;
  return told.length === 0 ? readLine : `${readLine}\n- ${TOLD}${backticked(told)}`;
}

/**
 * The stamp a plan holds, or null for a plan without one. A stamp that does not hold its hash, or whose quoted description does not hash to it, is no stamp: the plan is then never read as stale, the same
 * as one a person attached. PURE.
 *
 * @param plan the plan's text
 */
export function parseStamp(plan: string): PlanStamp | null {
  const section = stampLines(plan);
  if (section === null) return null;
  const hash = fieldOf(section, HASH);
  if (hash === undefined || !/^[0-9a-f]{64}$/.test(hash)) return null;
  const updated = fieldOf(section, UPDATED);
  const quoted = section.filter((line) => line.startsWith(">"));
  const description = unquote(quoted);
  if (descriptionHash(description) !== hash) return null;
  return { updatedAt: updated === undefined || updated === NO_UPDATED ? null : updated, hash, files: listedIn(section, FILES), description, ...movedFields(section) };
}

/** What the stamp's `section` records of moved files: {@link movedLines} read back. PURE. */
function movedFields(section: readonly string[]): Pick<PlanStamp, "ticketRead" | "told"> {
  const ticketRead = fieldOf(section, TICKET_READ);
  const told = listedIn(section, TOLD);
  return { ...(ticketRead === undefined ? {} : { ticketRead }), ...(told.length === 0 ? {} : { told }) };
}

/**
 * The value of the stamp's `- <label>` line, trimmed, or undefined when no line has that label. PURE.
 *
 * @param section the lines of the stamp's section
 * @param label the label the line starts with, after its dash
 */
function fieldOf(section: readonly string[], label: string): string | undefined {
  return section.find((line) => line.startsWith(`- ${label}`))?.slice(`- ${label}`.length).trim();
}

/**
 * The lines of the stamp's section, or null.
 *
 * @param plan the plan's text
 */
function stampLines(plan: string): string[] | null {
  const lines = plan.split("\n");
  const start = lines.findIndex((line) => line.trim() === STAMP_HEADING);
  if (start === -1) return null;
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((line) => /^#{1,6}\s/.test(line));
  return end === -1 ? rest : rest.slice(0, end);
}

/**
 * The pull requests among `urls` that the plan's `## What the blockers found` section does not name. A plan with no such section names none. PURE.
 *
 * @param plan the plan's text
 * @param urls the pull request addresses to check
 */
export function unnamedIn(plan: string, urls: readonly string[]): string[] {
  const named = urlsNamedIn(plan);
  return urls.filter((url) => !named.includes(url));
}

/**
 * The addresses a plan's `## What the blockers found` section names, each once, with the punctuation of the sentence around it left off. PURE.
 *
 * @param plan the plan's text
 */
export function urlsNamedIn(plan: string): string[] {
  const urls = (findingsSection(plan) ?? "").match(/https?:\/\/[^\s)>\]`"']+/g) ?? [];
  return [...new Set(urls.map((url) => url.replace(/[.,;:]+$/, "")))];
}

/**
 * The text of a plan's `## What the blockers found` section, or null when it has none: from the heading to the next heading of its own level or above. PURE.
 *
 * @param plan the plan's text
 */
export function findingsSection(plan: string): string | null {
  const lines = plan.split("\n");
  const start = lines.findIndex((line) => line.trim().toLowerCase() === FINDINGS_HEADING.toLowerCase());
  if (start === -1) return null;
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((line) => /^#{1,2}\s/.test(line));
  return (end === -1 ? rest : rest.slice(0, end)).join("\n");
}
