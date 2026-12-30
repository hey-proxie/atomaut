import { chosenProject, projectCounts } from "../../../../src/ticket-mode/board-view/view-types-and-filters/pick-filters.ts";
import { YOU } from "../../../../src/ticket-mode/ticket-picking/assignee-filter.ts";
import { goalEntries, mergedTickets, ofPicked, pickerEntries, ticketsInScope } from "../shell-model.ts";
import type { DerivedInputs } from "./derived-projects.types.ts";

export function derivedOf({ ticketsData, ticketsReadData, extra, configData, picked, projectNames, read, rememberedProject }: DerivedInputs) {
  const listed = ticketsData === null ? [] : ticketsData;
  const readTickets = ticketsReadData === null ? [] : ticketsReadData;
  const names = projectNames === null ? [] : projectNames;
  const allTickets = mergedTickets(readTickets, extra);
  const counted = projectCounts(listed);
  const projects = picked === null ? counted : pickerEntries(names, listed, { mine: ticketsInScope(readTickets, configData, YOU).length, read });
  const project = picked ?? chosenProject(counted, rememberedProject);
  const projectTickets = ofPicked(listed, project);
  return { allTickets, projects, project, projectTickets, goals: goalEntries(projectTickets) };
}
