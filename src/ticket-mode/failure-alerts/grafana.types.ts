/** One alert Grafana fires or holds: its state, its labels, its annotations and when it became active. */
export type Alert = Readonly<{ state: string; labels: Readonly<Record<string, string>>; annotations?: Readonly<Record<string, string>>; activeAt?: string }>;

/** What Grafana's answer carries: its data, with the list of alerts in it. */
export type AlertsAnswer = { data?: { alerts?: Alert[] } };

/** Where the firing alerts are read from: Grafana's address, and the file that holds its token. */
export type GrafanaRead = Readonly<{ grafana: string; tokenFile: string }>;
