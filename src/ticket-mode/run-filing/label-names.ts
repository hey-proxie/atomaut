// @ts-check
/**
 * The labels the brief of a new-ticket run lists (HEY-579), so that its writer names each one as the team has it and has nothing to guess.
 */
import { messageOf } from "../pool/pool-state.ts";
import type { LabelNamesAsk } from "./label-names.types.ts";

/**
 * The brief's section of the team's label names, or nothing: with no team known, no labels, a tracker that cannot list them, or a read that fails, which is logged in one line. It never stops a run.
 * @param ask what the names are read for
 */
export async function labelNamesSection(ask: LabelNamesAsk): Promise<string> {
  try {
    return await sectionOf(ask);
  } catch (error) {
    ask.log(`the new-ticket brief lists no labels: ${messageOf(error).split("\n", 1)[0]}`);
    return "";
  }
}

/** The section of `ask`'s labels, or nothing when there is none to list; a read that fails is thrown. */
async function sectionOf(ask: LabelNamesAsk): Promise<string> {
  const { setup } = ask.source;
  const team = setup === undefined ? null : await teamOf(ask);
  if (setup === undefined || team === null) return "";
  const names = [...new Set(await setup.labels(team))].map((name) => `\`${name}\``);
  return names.length === 0 ? "" : `\n## The labels\n\nTeam \`${team}\` has these labels. Name a label exactly as it is listed here, without its group: ${names.join(", ")}.\n`;
}

/**
 * The team the board files the run's tickets in, as far as is known before it runs: the request's, else the form's parent's, else the one `tickets.pick` names, else null.
 * @param ask what the names are read for
 * @param ask.source the tracker the parent is read from
 * @param ask.team the team the request set
 * @param ask.parent the parent the form names
 * @param ask.pickTeam the team `tickets.pick` names
 */
async function teamOf({ source, team, parent, pickTeam }: LabelNamesAsk): Promise<string | null> {
  if (team !== undefined) return team;
  const held = parent === undefined ? null : await source.read(parent);
  return held?.team ?? pickTeam;
}
