/**
 * The ticket sessions Claude Code keeps on this host, and one session's cost read from its transcript and its helpers'.
 */
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

import { readTurns } from "../outcomes/round-tokens.ts";
import { sessionCost } from "./session-cost.ts";
import type { FileText, Helpers, Selection, SessionFile, SessionRead } from "./skill-cost.types.ts";
import { eventsOf } from "./transcript-events.ts";

/** A ticket session's project folder ends in its worktree: `…-tickets-worktrees-<KEY>`, or a repository under it. */
const TICKET_FOLDER = /-tickets-worktrees-([A-Z][A-Z0-9]*-\d+)(?:-|$)/;
const TRANSCRIPT = ".jsonl";

/** Claude Code's projects folder, as `environment` names its configuration folder. */
export const projectsRoot = (environment: NodeJS.ProcessEnv): string => join(environment.CLAUDE_CONFIG_DIR ?? join(homedir(), ".claude"), "projects");

/** The ticket transcripts under `root` that `selection` asks for, newest first. */
export function ticketSessions(root: string, selection: Selection): SessionFile[] {
  const { sessions, tickets, since = 0 } = selection;
  return readdirSync(root).flatMap((folder) => sessionsIn(join(root, folder), TICKET_FOLDER.exec(folder)?.[1]))
    .filter(({ ticket, modified }) => (tickets.length === 0 || tickets.includes(ticket)) && modified >= since)
    .toSorted((a, b) => b.modified - a.modified)
    .slice(0, sessions);
}

function sessionsIn(folder: string, ticket: string | undefined): SessionFile[] {
  if (ticket === undefined) return [];
  return readdirSync(folder).filter((name) => name.endsWith(TRANSCRIPT)).map((name) => {
    const file = join(folder, name);
    return { ticket, session: name.slice(0, -TRANSCRIPT.length), file, modified: statSync(file).mtimeMs };
  });
}

/** One `found` session's cost; its helpers' transcripts are under a folder of the same name. */
export function readSession(found: SessionFile): SessionRead {
  const { ticket, session, file } = found;
  const text = textOf(file);
  if ("unreadable" in text) return { ticket, session, unreadable: text.unreadable };
  const read = eventsOf(text.text, file);
  if ("unreadable" in read) return { ticket, session, unreadable: read.unreadable };
  const helpers = readHelpers(join(file.slice(0, -TRANSCRIPT.length), "subagents"));
  return sessionCost({ ticket, session, ...read, ...helpers });
}

function textOf(file: string): FileText {
  try {
    return { text: readFileSync(file, "utf8") };
  } catch (error) {
    return { unreadable: `${file} could not be read (${(error as Error).message})` };
  }
}

function readHelpers(folder: string): Helpers {
  const names = existsSync(folder) ? readdirSync(folder).filter((name) => name.endsWith(TRANSCRIPT)) : [];
  const reads = names.map((name) => readTurns(join(folder, name)));
  return {
    helpers: reads.flatMap((read) => ("turns" in read ? [[...read.turns]] : [])),
    unread: reads.flatMap((read) => ("unreadable" in read ? [read.unreadable] : [])),
  };
}
