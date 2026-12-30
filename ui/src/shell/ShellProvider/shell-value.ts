import { contextParentsOf, goalShown, runningCount } from "../shell-model.ts";
import type { ConnectionReadsProps } from "../ShellProvider.types.ts";
import { PROJECT_MEMORY, remembered } from "../storage.ts";
import { browserFetch } from "./shell-context.ts";
import type { Choices, ChooseProject, ChooseScope, ConnectionState } from "./shell-value.types.ts";

export function connectionValue({ listing, connection, switchConnection, retryConnections, fetchWith = browserFetch }: Omit<ConnectionReadsProps, "children">, { client }: ConnectionState) {
  return {
    connectionsReady: true, client, fetch: fetchWith, connections: listing.connections, connection, connectionsRefusal: listing.refusal, switchConnection, retryConnections,
  };
}

export function readsValue({ polls, tickets, unreachable, reconnected, checkNow, writers }: ConnectionState) {
  return { queue: polls.queue, update: polls.update, unreachable, reconnected, checkNow, config: polls.config.data, tickets, writers };
}

export function scopesValue({ choices, polls, tickets, derived }: ConnectionState) {
  const { reads, picks: { scope } } = choices;
  return {
    scope, held: reads.held, allTickets: derived.allTickets, readingScope: reads.reading, scopesRead: reads.read,
    chooseScope: scopeChooser(choices),
    contextParents: contextParentsOf(derived.allTickets, reads.parents, { config: polls.config.data, scope }),
    runningRuns: polls.queue.data === null ? null : runningCount(polls.queue.data),
    ticketCount: tickets.data === null ? null : derived.projectTickets.length,
  };
}

function scopeChooser({ setScopeChoice, reads }: Choices): ChooseScope {
  return (next) => {
    setScopeChoice(next);
    reads.readScope(next);
  };
}

export function projectsValue({ choices, derived }: ConnectionState) {
  return {
    projects: derived.projects, project: derived.project, chooseProject: projectChooser(choices),
    goals: derived.goals, goal: goalShown(derived.goals, choices.goalChoice), chooseGoal: choices.setGoalChoice, projectTickets: derived.projectTickets,
  };
}

function projectChooser({ setRememberedProject, storage, projectsOn, setScopeChoice }: Choices): ChooseProject {
  return (name) => {
    setRememberedProject(name);
    remembered(storage, PROJECT_MEMORY, name);
    if (projectsOn) setScopeChoice(null);
  };
}
