// @ts-check
/**
 * The settings row of `tickets.eventSources` (HEY-287): which source of GitHub changes each repository uses.
 */
import type { SchemaEntry } from "./config-schema.ts";

/** The rows of the event sources' setting, spread into the schema where the `tickets` block's other rows are. */
export const EVENT_SOURCES_ROWS: readonly SchemaEntry[] = [
  { key: "tickets.eventSources", file: "host.json", group: "Events", type: "map of a name in clones to \"auto\", \"webhook\" or \"poll\"", absent: "default", default: "{}, which is \"auto\" for every repository",
    explanation: "How the board learns at once of a change on GitHub in each repository, beside its timers, which always run. \"auto\" uses the webhook when this machine's event receiver is up and has delivered something from the repository in the last 7 days, else polling. \"webhook\" uses the receiver as soon as it is up, with no earlier delivery needed. \"poll\" passes the repository's deliveries over. The Machine page's \"GitHub changes\" says each repository's source and why.", breaks: "A name that clones does not have, or another word, is refused by name. \"webhook\" for a repository that has no webhook leaves it to the timers, as \"poll\" does, though the board says Webhook.", edit: { editable: true, input: "json", applies: "board" } },
];
