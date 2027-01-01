/** A target of a panel: what it asks for and what its line is called. */
type Query = { expr: string; legendFormat: string };

/** The parts of the collector's memory panel the tests read. */
export type MemoryPanel = {
  title: string;
  repeat: string;
  gridPos: { y: number; h: number; w: number };
  targets: Query[];
  fieldConfig: { defaults: { unit: string; min: number; noValue?: string }; overrides: { matcher: { options: string }; properties: { id: string; value: unknown }[] }[] };
};

/** A dashboard as Grafana's search lists it. */
export type FoundDashboard = { uid: string; title: string };

/** Grafana's answer for one dashboard: what the tests read of its panels. */
export type ServedDashboard = { dashboard: { panels: { title: string }[] } };

/** What the tests read of the rendered Vector configuration's sinks. */
export type MetricsSink = { sinks: { metrics: { inputs: string[] } } };

/** The parts of a data source the tests read, in Grafana's provisioning file and in its answer. */
export type DataSources = { datasources: DataSource[] };

/** One data source, by its name. */
export type DataSource = { name: string };
