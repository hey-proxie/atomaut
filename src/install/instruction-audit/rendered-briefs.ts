/** The planner's, worker's and reviewer's briefs of a fixture ticket, as this checkout writes them. The register names this file, and the audit reads the rules of what it returns. */
import type { Ticket } from "../../plugins/contracts/tracker-records.types.ts";
import { briefText, planBriefText, reviewBriefText } from "../../ticket-mode/worker-files/worker-files.ts";
import type { RenderedBrief } from "./brief-rules.types.ts";

/** Its words give no order, so that every rule of a brief is one the tool wrote. */
const TICKET = { key: "FIX-1", title: "A fixture ticket", description: "A button gives no feedback.", url: "https://tracker.invalid/FIX-1",
  branch: "fix-1-button", status: "Backlog", statusOrder: 0, team: "FIX", project: null, priority: 3, parent: null } as Ticket;
const CLONES = { app: "/fixture/app" };
const FOLDER = "/fixture/tickets/worktrees/FIX-1";
const TICKET_DIRECTORY = "/fixture/tickets/FIX-1";
const PULLS = [{ repo: "app", url: "https://code.invalid/app/pull/1" }];

export function renderedBriefs(): RenderedBrief[] {
  const ticket = TICKET;
  return [
    { name: "planner", text: planBriefText({ ticket, ticketDir: TICKET_DIRECTORY, planDir: `${TICKET_DIRECTORY}/plan`, attachments: [], clones: CLONES, run: "one planner" }) },
    { name: "worker", text: briefText({ ticket, folder: FOLDER, ticketDir: TICKET_DIRECTORY, attachments: [], clones: CLONES, worktreeCommand: "atomaut ticket:worktree", prOpenCommand: "atomaut pr:open" }) },
    { name: "reviewer", text: reviewBriefText({ ticket, folder: FOLDER, ticketDir: TICKET_DIRECTORY, prs: PULLS, resumed: false }) },
  ];
}
