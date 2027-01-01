/**
 * The ticket's text out of a brief the board saved (`<stateDir>/tickets/<KEY>/brief.md`). Only the ticket's own sections are taken: the rest of a brief is the worker's
 * instructions, and the sections that name merged steps would give the answer away.
 */
import type { SavedTicket, TicketBounds } from "./case.types.ts";

const TICKET_HEADING = "\n## The ticket\n";
const FILES_HEADING = "\n## Files from the ticket\n";
const COMMENTS_HEADING = "\n## The ticket's comments\n";
const PARENT_HEADING = "\n## The parent ticket\n";
const PULLS_HEADING = "\n## The pull requests\n";
const PARENT_FILES = "\n### Files from ";
const READ_LINE = /^Read from the tracker at (\S+?);.*$/m;

/**
 * The saved ticket, or null for a brief of another shape. A work or planning brief ends the ticket at its files; a review brief quotes the description and names no file. PURE.
 * @param brief the brief's text
 */
export function savedTicket(brief: string): SavedTicket | null {
  const start = brief.indexOf(TICKET_HEADING);
  if (start === -1) return null;
  const files = brief.lastIndexOf(FILES_HEADING);
  return files < start ? reviewTicket(brief, start) : workTicket(brief, { start, files });
}

const headingTitle = (brief: string): string => /^# (?:Plan )?[A-Za-z0-9]+-\d+: (.*)$/m.exec(brief)?.[1] ?? "";

function workTicket(brief: string, { start, files }: TicketBounds): SavedTicket {
  return { title: headingTitle(brief), ...ownSections(brief.slice(start + TICKET_HEADING.length, files)), ...fileSections(brief.slice(files)) };
}

/** The ticket of a review brief, whose ticket section starts at `start` of `brief`, or null when it quotes none. */
function reviewTicket(brief: string, start: number): SavedTicket | null {
  const end = brief.indexOf(PULLS_HEADING, start);
  if (end === -1) return null;
  const body = brief.slice(start, end);
  const quoted = body.split("\n").filter((line) => line.startsWith(">")).map((line) => line.replace(/^> ?/, ""));
  if (quoted.length === 0) return null;
  const title = headingTitle(brief).replace(/^.*? for /, "");
  return { title, description: quoted.join("\n").trim(), comments: "", readAt: READ_LINE.exec(body)?.[1] ?? null, parent: "", files: [], hasParentFiles: false };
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

/** The parent ticket and the file paths, out of the brief's `rest` from the files heading on. The parent's files are named by path only, so its list is cut. */
function fileSections(rest: string): Pick<SavedTicket, "parent" | "files" | "hasParentFiles"> {
  const files = listedFiles(sectionFrom(rest, FILES_HEADING));
  const [parent, parentFiles = ""] = sectionFrom(rest, PARENT_HEADING).split(PARENT_FILES);
  return { parent: parent.trim(), files, hasParentFiles: listedFiles(parentFiles).length > 0 };
}

const listedFiles = (section: string): string[] => section.matchAll(/^- `(.+)`$/gm).map((match) => match[1]).toArray();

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
