// @ts-check
/** The settings row of `tickets.monitoring` (HEY-289), spread into the schema where the `tickets` block's other rows are. */
import type { SchemaEntry } from "./config-schema.types.ts";

export const MONITORING_ROWS: readonly SchemaEntry[] = [
  { key: "tickets.monitoring", file: "host.json", group: "Workers", type: "{ grafana, tokenFile, logs, metrics, dashboards, dashboardFiles }", absent: "unset", default: null,
    explanation: "The optional monitoring stack (docs/guide/monitoring.md). grafana and tokenFile (a file that holds a Viewer token): each firing alert is an item of needs_attention; set on one board only, the store host's. logs: what `atomaut errors` and `atomaut monitoring` read; absent, they ask the read door at metrics, and with neither `errors` reads this host's own journal. metrics: where the board's call and failure counts, and once a minute its slot, run and queue figures, are sent; a host whose board ships to the store needs it too. dashboards: repositories as owner/name, whose grafana/*.json the store host's update takes into Grafana. dashboardFiles: single files as { repository, path, branch }, for a file kept elsewhere or on another branch; a repository is in one of the two. Absent, the board reads and sends nothing.",
    breaks: "Another key, an address that is not http or https, a tokenFile that is not an absolute path, grafana without tokenFile, and dashboards that is not a list of owner/name or names one twice, and dashboardFiles with an entry that is not { repository, path, branch }, two files of one repository with one name, or a repository dashboards names, are refused by name. A wrong address becomes one item after an hour.",
    edit: { editable: true, input: "json", applies: "board" } },
];
