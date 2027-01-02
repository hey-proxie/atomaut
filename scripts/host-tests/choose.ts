/** Which host test files of a group a change reaches (HEY-474). It needs no installed package, so CI chooses before it installs. */
import { filesReaching } from "../rstest/import-graph.ts";
import type { ChooseInput, IsChosen } from "./choose.types.ts";
import { GROUPS, HOST_ONLY } from "./groups.ts";
import type { GroupName } from "./groups.types.ts";

/** A change to how the host tests are run runs every one. */
const RUNS_EVERY_GROUP = /^(scripts\/host-tests\/|\.github\/workflows\/host-tests\.yml$)/;
/** The installed monitoring files are read by a path the import graph cannot see. */
const MONITORING = /^host\/monitoring\//;
const MONITORING_GROUPS: ReadonlySet<GroupName> = new Set<GroupName>(["alerts", "shipping", "stores"]);

/**
 * The files of `group` to run for the change.
 * @param group the group asked for
 * @param input the change and the import graph
 */
export function chooseFiles(group: GroupName, input: ChooseInput): string[] {
  const isAll = input.changed.some((path) => RUNS_EVERY_GROUP.test(path) || (MONITORING_GROUPS.has(group) && MONITORING.test(path)));
  return GROUPS[group].filter(isAll ? () => true : reachedBy(input));
}

/**
 * The files no group runs that the change reaches, each with why.
 * @param input the change and the import graph
 * @param hostOnly the files no group runs, each with why
 */
export function hostOnlyReached(input: ChooseInput, hostOnly: Readonly<Record<string, string>> = HOST_ONLY): string[] {
  const isReached = reachedBy(input);
  return Object.entries(hostOnly).filter(([file]) => isReached(file)).map(([file, reason]) => `${file}: no host group runs it, ${reason}`);
}

function reachedBy({ changed, sources, importers }: ChooseInput): IsChosen {
  const reached = filesReaching(importers, sources, { changed });
  return (file) => changed.includes(file) || reached.has(file);
}
