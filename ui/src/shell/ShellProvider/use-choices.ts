import { useEffect, useState } from "react";

import { ANYONE } from "../../../../src/ticket-mode/ticket-picking/assignee-filter.ts";
import type { PollView } from "../../api/use-poll.types.ts";
import { ALL_GOALS_ID, isLive, MY_TICKETS, pickedProject, projectRead, scopeOf } from "../shell-model.ts";
import { browserStorage, PROJECT_MEMORY, recalled } from "../storage.ts";
import { useScopeReads } from "../use-scope-reads.ts";
import type { ScopeReads } from "../use-scope-reads.types.ts";
import type { ChoicesInputs, PicksInputs } from "./use-choices.types.ts";

const isFresh = (read: PollView<unknown>): boolean => isLive(read.state) && !read.cached;

export function useChoices({ client, config, ticketsRead }: ChoicesInputs) {
  const storage = browserStorage();
  const [rememberedProject, setRememberedProject] = useState(() => recalled(storage, PROJECT_MEMORY));
  const [goalChoice, setGoalChoice] = useState(ALL_GOALS_ID);
  const isProjectsOn = config.data?.projects === true;
  const reads = useScopeReads(client, { listed: isFresh(ticketsRead), onDemand: isFresh(config) && config.data?.scopes === true, projects: isFresh(config) && isProjectsOn });
  const [scopeChoice, setScopeChoice] = useState<string | null>(null);
  const picks = picksOf({ projectsOn: isProjectsOn, projectNames: reads.projectNames, rememberedProject, configData: config.data, scopeChoice, refusal: reads.refusal });
  useReadPicked(picks.inAProject && picks.picked !== null ? picks.picked : null, reads.readProject);
  return { storage, rememberedProject, setRememberedProject, goalChoice, setGoalChoice, setScopeChoice, projectsOn: isProjectsOn, reads, picks };
}

function useReadPicked(target: string | null, readProject: ScopeReads["readProject"]): void {
  useEffect(() => {
    if (target !== null) readProject(target);
  }, [target, readProject]);
}

/**
 * Which project and Assignee scope the page shows, and the sentence of a refused scope read that belongs to it. A project's list starts on Anyone so that it holds the project's tickets whoever has them.
 * @param picks the inputs the choice is made from.
 * @param picks.projectsOn whether the instance reads a project at a time.
 * @param picks.projectNames the projects the tracker lists, or null until read.
 * @param picks.rememberedProject the project this browser picked last, or null.
 * @param picks.configData the instance's config, or null until read.
 * @param picks.scopeChoice the Assignee scope the person chose, or null for the default.
 * @param picks.refusal the last refused scope read, or null.
 */
function picksOf({ projectsOn, projectNames, rememberedProject, configData, scopeChoice, refusal }: PicksInputs) {
  const picked = projectsOn ? pickedProject(projectNames, rememberedProject) : null;
  const isInAProject = picked !== null && picked !== MY_TICKETS;
  const scope = scopeOf(configData, scopeChoice ?? (isInAProject ? ANYONE : null));
  const isRefused = refusal !== null && (refusal.scope === scope || (isInAProject && refusal.scope === projectRead(picked)));
  return { picked, inAProject: isInAProject, scope, refusalSentence: isRefused ? refusal?.sentence ?? null : null };
}
