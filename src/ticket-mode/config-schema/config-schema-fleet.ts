// @ts-check
/**
 * The settings row of `tickets.fleetCommand` (HEY-187), in the order `config-schema.ts` lists it: the command the board runs to read a fleet job or a fleet lease a worker waits on.
 */
import type { SchemaEntry } from "./config-schema.types.ts";

const HOST = "host.json" as const;

/** The row of the fleet client's setting, spread into the schema where the `tickets` block's other rows are. */
export const FLEET_COMMAND_ROWS: readonly SchemaEntry[] = [
  { key: "tickets.fleetCommand", file: HOST, group: "Workers", type: "list of strings: a command", absent: "default", default: "[\"fleet\"]",
    explanation: "The job service's client, as the command the board runs, before `job status <id> --json`, to read a fleet job a worker declared it waits on (HEY-187), and before `lease list --json`, to read a fleet lease it waits on (HEY-248). The default runs a program called fleet from the board's own PATH. A host whose client is a script in a checkout names how to run it, such as [\"pnpm\", \"--silent\", \"--dir\", \"/root/control\", \"run\", \"fleet\", \"--\"]; a banner printed before the JSON is tolerated, but --silent leaves it out. A run's wait on a fleet job ends when the job is done, failed or cancelled, and its wait on a lease when no such lease is held, so a client the board cannot run leaves it waiting to its deadline: after three reads in a row that cannot start it, the board says so once in its log, naming this setting.", breaks: "An empty list, or one with a part that is not a non-empty string, refuses the board's start, naming the setting. A command that does not run leaves every fleet-job and fleet-lease wait unread until its deadline.", edit: { editable: true, input: "json", applies: "board" } },
];
