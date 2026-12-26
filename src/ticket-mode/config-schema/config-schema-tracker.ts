// @ts-check
/**
 * The settings rows of the states and tickets the board uses in the tracker, in the order `config-schema.ts` lists them: the state a started ticket moves to, and (HEY-8) the epic the board's own tickets are filed by and
 * the repository the tool's own defects are filed against.
 */
import type { SchemaEntry } from "./config-schema.types.ts";

const HOST = "host.json" as const;

/** The rows of the tracker's states and the board's own tickets, spread into the schema where the `tickets` block's other rows are. */
export const TRACKER_ROWS: readonly SchemaEntry[] = [
  { key: "tickets.workingState", file: HOST, group: "Tracker", type: "a state's name in the tracker", absent: "unset", default: null,
    aliasOf: "tickets.providers.tracker.workingState", explanation: "The state a ticket moves to as a worker starts implementing it, such as \"In Progress\", if it has not started yet. Absent leaves its state alone. A planning run moves nothing. The ticket goes back to the state it came from when its run ends without a pull request.", breaks: "A name the tracker lacks fails that move, not the run. A team with no state of that name keeps the ticket's state, and the board's log says so.", edit: { editable: false, why: "an alias; move it with atomaut doctor --fix, to tickets.providers.tracker.workingState" } },
  { key: "tickets.dependencyEpic", file: HOST, group: "Tracker", type: "a ticket's key, such as ENG-12", absent: "unset", default: null,
    explanation: "The epic that dependency updates belong to. Every ticket the board files of its own accord (a Dependabot major or red group, a watchdog defect, a check red on main, an unrouted wait) goes to this ticket's team, and a dependency ticket relates to it. Unset, the board files none of them and says so once in its log; `atomaut doctor --fix`, and onboarding, create the epic and set this.", breaks: "A value that is not one word refuses the host file, naming the setting. A key the tracker cannot read, or a ticket with no team, files nothing, and the board's log names it.", edit: { editable: true, input: "text", applies: "board" } },
  { key: "tickets.toolRepository", file: HOST, group: "Tracker", type: "a repository as owner/name", absent: "unset", default: null,
    explanation: "The repository the tool's own defects are filed against: a watchdog that restarts the board too often, and a kind of wait on a person that nothing routes. Unset, the board asks for neither ticket and says so once in its log.", breaks: "A value that is not owner/name refuses the host file, naming the setting. The wrong repository sends the tool's defects to a worker of another one.", edit: { editable: true, input: "text", applies: "board" } },
];
