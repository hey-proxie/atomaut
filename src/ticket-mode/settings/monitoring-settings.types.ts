/** What `tickets.monitoring` names, each part null when it is not named. `grafana` and `tokenFile` are named together. */
export type MonitoringSettings = Readonly<{
  /** Grafana's address: its firing alerts are items of `needs_attention`. */
  grafana: string | null;
  /** The file that holds a Viewer token of that Grafana. */
  tokenFile: string | null;
  /** VictoriaLogs' address, which `atomaut errors` reads. */
  logs: string | null;
  /** VictoriaMetrics' address, or a shipping host's door to it, which the board's counters are sent to. */
  metrics: string | null;
  /** The repositories whose `grafana/` dashboards the store host takes (HEY-497), in order; absent when the host file names none. */
  dashboards?: readonly string[];
  /** The single dashboard files the store host takes (HEY-534), in order; absent when the host file names none. */
  dashboardFiles?: readonly DashboardFile[];
}>;

/** One dashboard file of a repository: its path from the root, and its branch, the default one when absent. */
export type DashboardFile = Readonly<{ repository: string; path: string; branch?: string }>;
