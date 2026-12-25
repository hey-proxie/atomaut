/** A log store that is started: its folder and the address its logs are asked at. */
export type LogStore = { dir: string; logs: string };

/** A query the alert rules or the dashboard make of the log store. */
export interface Query {
  path: string;
  query: string;
  from: number;
  step?: string;
}

/** The data of one query of an alert rule: its data source, its range and its expression. */
export type RuleData = { datasourceUid: string; relativeTimeRange?: { from: number }; model: { expr?: string } };

/** An alert rule file, as far as the test reads it: its groups, and the data of their rules. */
export type AlertRuleFile = { groups?: { rules: { data: RuleData[] }[] }[] };

/** A target of a dashboard panel: its query type and its expression. */
export type DashboardTarget = { queryType?: string; expr: string };

/** A dashboard panel, as far as the test reads it: its data source and its targets. */
export type DashboardPanel = { datasource?: { uid?: string }; targets?: DashboardTarget[] };

/** The dashboard file, as far as the test reads it: its panels. */
export type DashboardFile = { panels: DashboardPanel[] };

/** The state of the log store a test starts: whether it is up, and the environment its commands run in. */
export type StoreState = { isStarted: boolean; environment: NodeJS.ProcessEnv };
