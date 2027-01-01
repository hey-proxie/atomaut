/**
 * The ticket's text out of a brief the board saved (`<stateDir>/tickets/<KEY>/brief.md`). Only the ticket's own sections are taken: the rest of a brief is the worker's
 * instructions, and the sections that name merged steps would give the answer away.
 */
import type { SavedTicket } from "./case.types.ts";

const TICKET_HEADING = "\n## The ticket\n";
const FILES_HEADING = "\n## Files from the ticket\n";
const COMMENTS_HEADING = "\n## The ticket's comments\n";
const PARENT_HEADING = "\n## The parent ticket\n";
const READ_LINE = /^Read from the tracker at (\S+?);.*$/m;

/**
 * The saved ticket, or null for a brief with no ticket section, as a planning or review brief of another shape may be. PURE.
 * @param brief the brief's text
 */
export function savedTicket(brief: string): SavedTicket | null {
  const start = brief.indexOf(TICKET_HEADING);
  const files = brief.lastIndexOf(FILES_HEADING);
  if (start === -1 || files < start) return null;
  const title = /^# (?:Plan )?[A-Za-z0-9]+-\d+: (.*)$/m.exec(brief)?.[1] ?? "";
  return { title, ...ownSections(brief.slice(start + TICKET_HEADING.length, files)), ...fileSections(brief.slice(files)) };
}

/** The description and comments, out of the brief's `body` between the ticket's heading and its files. */
function ownSections(body: string): Pick<SavedTicket, "description" | "comments" | "readAt"> {
  const comments = body.lastIndexOf(COMMENTS_HEADING);
  const own = comments === -1 ? body : body.slice(0, comments);
  return {
    description: own.replace(/^\s*https?:\S+\s*$/m, "").replace(READ_LINE, "").trim(),
    comments: comments === -1 ? "" : body.slice(comments).trim(),
    readAt: READ_LINE.exec(own)?.[1] ?? null,
  };
}

/** The parent ticket and the file paths, out of the brief's `rest` from the files heading on. */
function fileSections(rest: string): Pick<SavedTicket, "parent" | "files"> {
  const files = sectionFrom(rest, FILES_HEADING).matchAll(/^- `(.+)`$/gm).map((match) => match[1]).toArray();
  return { parent: sectionFrom(rest, PARENT_HEADING), files };
}

/** Out of `text`, what runs from `heading` to the next second-level heading, or nothing when there is none. */
function sectionFrom(text: string, heading: string): string {
  const start = text.indexOf(heading);
  if (start === -1) return "";
  const end = text.indexOf("\n## ", start + heading.length);
  return text.slice(start, end === -1 ? text.length : end).trim();
}

/**
 * The sections of a description that say when the ticket is done. PURE.
 * @param description the ticket's description
 */
export function acceptanceOf(description: string): string {
  return sectionsOf(description)
    .filter((section) => /^## (?:Acceptance|Done[ -]when)/i.test(section))
    .map((section) => section.trim())
    .join("\n\n");
}

/** The time budget the ticket's `description` states, or null. PURE. */
export function timeBudgetOf(description: string): string | null {
  const section = sectionsOf(description).find((part) => /^## Time budget/i.test(part));
  return section === undefined ? null : section.replace(/^## .*$/m, "").trim();
}

const sectionsOf = (description: string): string[] => description.split(/^(?=## )/m);
