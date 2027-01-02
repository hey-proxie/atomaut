/**
 * What each skill cost the ticket sessions changed since a time, for the board's figures. A session that was read whole, and whose files have the size and time they had then, is not read again.
 */
import { existsSync, statSync } from "node:fs";

import { messageOf } from "../../pool/pool-state.ts";
import { reportOf } from "../report.ts";
import { rowName } from "../report-text.ts";
import { helperFiles, readSession, ticketSessions } from "../session-files.ts";
import type { Parts, SessionFile } from "../skill-cost.types.ts";
import { addParts } from "../units.ts";
import type { KeptSession, KeptSessions, ReadSession, SkillWeek, Week, WeekAsk } from "./week.types.ts";

/** Each skill's figures over the ticket sessions under `root` changed since `since`, reading only what `kept` does not hold. */
export function skillWeekOf({ root, since, kept }: WeekAsk): Week {
  const read = sessionsSince(root, since).map((session) => measuredOf(session, kept));
  const sessions = read.map(({ measured }) => measured);
  const unread = read.flatMap(({ newlyUnread }) => newlyUnread);
  return { skills: addedUp(sessions), kept: new Map(read.map(({ file, measured }) => [file, measured])), unread };
}

/** The ticket sessions under `root` changed since `since`. A host where no session has run yet has no folder: that is no session, not a failed read. */
const sessionsSince = (root: string, since: number): SessionFile[] => (existsSync(root) ? ticketSessions(root, { sessions: Infinity, tickets: [], since }) : []);

/** The figures of `session`: those `kept` holds when its files are as they were and were all read, and otherwise read now. Only a reason `kept` does not hold is new. */
function measuredOf(session: SessionFile, kept: KeptSessions): ReadSession {
  const { file } = session;
  const known = kept.get(file);
  const measured = figuresOf(session, known);
  return { file, measured, newlyUnread: measured.unread.filter((why) => known?.unread.includes(why) !== true) };
}

/** What `known` holds of `session` when it still stands, and otherwise its figures read now; a session whose files cannot even be looked at costs only itself. */
function figuresOf(session: SessionFile, known: KeptSession | undefined): KeptSession {
  try {
    const signature = signatureOf(session.file);
    return known?.signature === signature && known.unread.length === 0 ? known : measure(session, signature);
  } catch (error) {
    return { signature: "", skills: new Map(), unread: [`${session.ticket} ${session.session}: ${messageOf(error)}`] };
  }
}

/** The size and time of the transcript `file` and of each of its helpers'. */
const signatureOf = (file: string): string => [file, ...helperFiles(file)].map((each) => {
  const { size, mtimeMs } = statSync(each);
  return `${each}:${size}:${mtimeMs}`;
}).join("\n");

/** The parts of `session` by skill, its models added, kept under `signature`; one that cannot be read has no skill, so it is never counted as 0. */
function measure(session: SessionFile, signature: string): KeptSession {
  const report = reportOf([readSession(session)]);
  const rows = Map.groupBy(report.skills, rowName);
  const skills = new Map(rows.entries().map(([name, each]) => [name, summed(each.map(({ spend }) => spend.parts))]));
  return { signature, skills, unread: report.unread };
}

/** Each skill of the `sessions`: how many used it, and its parts added. */
function addedUp(sessions: readonly KeptSession[]): SkillWeek[] {
  const used = sessions.flatMap(({ skills }) => skills.entries().toArray());
  const bySkill = Map.groupBy(used, ([skill]) => skill);
  return bySkill.entries().map(([skill, each]) => ({ skill, sessions: each.length, parts: summed(each.map(([, parts]) => parts)) })).toArray();
}

/** The parts of `all` added; there is at least one, as a group has. */
function summed(all: readonly Parts[]): Parts {
  let total = all[0] as Parts;
  for (const parts of all.slice(1)) total = addParts(total, parts);
  return total;
}
