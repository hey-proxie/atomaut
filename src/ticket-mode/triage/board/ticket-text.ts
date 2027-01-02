// @ts-check
/**
 * The tickets a group of notes becomes (HEY-675): the title and the text the board files, cut into several where one call takes no more. PURE. The title, the cause and the impacts are a session's words over workers'
 * text, so none of them gets any authority (`neutralised`). The notes' whole texts are added by `file_ticket` itself.
 */
import { neutralised, withParts } from "../../board-filing/into-ticket/parts.ts";
import { ACTION_MAX } from "../../board-filing/route/named.ts";
import { TEXT_CHARS, TITLE_CHARS } from "../../board-routes/tracker-write-route/request-checks.ts";
import { IMPORTANCES } from "../answers.ts";
import type { Group, Importance, Note } from "../triage.types.ts";
import type { Standing } from "./standing.types.ts";
import type { Cut, Part, Parted, TextAsk, TextOf } from "./ticket-text.types.ts";

/** Room for ` (12 of 12)` after a title. */
const COUNTER_CHARS = 12;

const oneLine = (text: string): string => text.replaceAll(/\s+/g, " ").trim();

/** The most important of `members`' importances. */
export const importanceOf = (members: readonly Standing[]): Importance => IMPORTANCES.find((each) => members.some(({ kept }) => kept.verdict.importance === each)) ?? "low";

/** Where `importance` stands, the most important first. */
export const rankOf = (importance: Importance): number => IMPORTANCES.indexOf(importance);

/**
 * The tickets the group of `ask` is filed as, in order of importance, and the notes too long to file by themselves.
 * @param ask the group, its notes and the time of the run that judged them
 */
export function partsOf(ask: TextAsk): Parted {
  const ordered = ask.members.toSorted((a, b) => rankOf(a.kept.verdict.importance) - rankOf(b.kept.verdict.importance));
  const { runs, tooLong } = cut(ordered, (run) => withNotes(ownText(ask, run), run.map(({ note }) => note)));
  const parts: Part[] = runs.map((run, at) => ({
    title: titled(ask.group, at, runs.length), description: ownText(ask, run), ids: run.map(({ kept }) => kept.id), repository: ask.group.repository,
    importance: importanceOf(run), serves: isQueued(ask.group, run),
  }));
  return { parts, tooLong };
}

/**
 * `members` cut into runs that one call takes, by their number and by how long `textOf` a run is, and those too long to go alone.
 * @param members the notes, in the order they are cut
 * @param textOf the text a run of them is sent as
 */
export function cut(members: readonly Standing[], textOf: TextOf): Cut {
  const runs: Standing[][] = [];
  const tooLong: Standing[] = [];
  for (const member of members) {
    const last = runs.at(-1);
    if (textOf([member]).length > TEXT_CHARS) tooLong.push(member);
    else if (last !== undefined && last.length < ACTION_MAX && textOf([...last, member]).length <= TEXT_CHARS) last.push(member);
    else runs.push([member]);
  }
  return { runs, tooLong };
}

/**
 * The text of the findings of `notes` as a ticket's parts hold them, after `own`, at its longest: a severity nobody recorded is written shorter than the longest one.
 * @param own what stands before the parts
 */
export function withNotes(own: string, notes: readonly Note[]): string {
  return withParts(own, notes.map(({ members }) => members.map(({ title, description, from, repository }) => ({ title, runKey: from, severity: "silent-failure" as const, repository, text: description }))), "heading");
}

/** What stands before the parts of a ticket of `members`, of the `group` judged in the run that started at `runAt`. */
function ownText({ group, runAt }: TextAsk, members: readonly Standing[]): string {
  const impacts = members.map(({ kept }) => `- ${oneLine(kept.verdict.impact)}`).join("\n");
  return [
    neutralised(group.cause),
    `Importance: ${importanceOf(members)}, as the board's triage judged it in the run of ${new Date(runAt).toISOString()}.`,
    "## Acceptance", neutralised(impacts),
    "## Done when", "- Each impact above no longer happens, shown by a test or a check that fails without the change.",
  ].join("\n\n");
}

const titled = (group: Group, at: number, of: number): string => {
  const title = oneLine(group.title).slice(0, TITLE_CHARS - COUNTER_CHARS);
  return of === 1 ? title : `${title} (${at + 1} of ${of})`;
};

/** Whether the ticket of `group` is to be queued: it serves the goal, and some of its `members` are not small. */
const isQueued = (group: Group, members: readonly Standing[]): boolean => group.servesGoal && members.some(({ kept }) => kept.verdict.verdict !== "small");
