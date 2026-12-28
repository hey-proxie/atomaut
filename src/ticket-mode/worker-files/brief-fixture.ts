/** The ticket, repositories, review and blocker values, and the brief builders, that the worker-files tests share. */
import type { Blocker, Ticket } from "../../plugins/contracts/tracker-records.types.ts";
import { ticketReadOf } from "../ticket-source/ticket-read.ts";
import { briefText, reviewBriefText } from "./worker-files.ts";

export const ticket = { key: "NBF-1270", title: "Refresh Data gives no feedback", description: "Clicking does nothing visible.", url: "https://linear.app/x/issue/NBF-1270",
  branch: "nbf-1270-refresh", status: "Backlog", statusOrder: 0, team: "NBF", project: null, priority: 3, parent: "NBF-1200" } as Ticket;
export const clones = { "nbl-ui-netbox": "/work/nbl-ui-netbox", "nbl-ui-platform-libs": "/work/nbl-ui-platform-libs" };

export const reviewed = [{ repo: "nbl-ui-netbox", url: "https://github.com/x/nbl-ui-netbox/pull/806" }];
export const review = (feedback?: string) => reviewBriefText({ ticket, folder: "/work/.tickets/NBF-1270", ticketDir: "/state/tickets/NBF-1270", prs: reviewed, resumed: true,
  ...(feedback !== undefined && { feedback }) });

export const PR_REVIEW = "a11ign:clean-code-review";
export const briefWith = (over: Partial<Parameters<typeof briefText>[0]> = {}) => briefText({ ticket, folder: "/work/.tickets/NBF-1270", ticketDir: "/state/tickets/NBF-1270",
  attachments: [], clones, worktreeCommand: "/node /tool/src/bin.ts ticket:worktree", prOpenCommand: "/node /tool/src/bin.ts pr:open", drafts: true, ...over });

export const READ = ticketReadOf({ description: ticket.description, updatedAt: "2026-10-21T09:30:00.000Z" }, Date.UTC(2026, 9, 21, 12, 0, 0));
export const READ_LINE = "Read from the tracker at 2026-10-21T12:00:00.000Z; the ticket was last updated 2026-10-21T09:30:00.000Z.";
export const REVIEWED_PR = [{ repo: "nbl-ui-netbox", url: "https://github.com/netboxlabs/nbl-ui-netbox/pull/806" }];

export const FINDING = { key: "A11-165", number: 3, url: "https://github.com/a11ign/announcement-emulator/pull/3", title: "feat: scripted replay", file: "/state/tickets/A11-166/blockers/A11-165-a11ign-announcement-emulator-3.md" };

export const OPEN_PULL = "https://github.com/a11ign/announcement-emulator/pull/4";
export const UNREAD_PULL = "https://github.com/a11ign/announcement-emulator/pull/5";
/** A blocker with a merged pull request the board read, an open one the tracker titled, and a merged one it has not read yet, and a blocker with none. */
export const BLOCKERS: Blocker[] = [
  { key: "A11-165", state: "completed", status: "Done", pulls: { [FINDING.url]: "merged", [OPEN_PULL]: "open", [UNREAD_PULL]: "merged" }, titles: { [OPEN_PULL]: "feat: second step" } },
  { key: "A11-170", state: "started", status: "In Progress", pulls: {} },
];
