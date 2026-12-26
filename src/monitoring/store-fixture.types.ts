/** An alert the store's Grafana holds: its state, and its labels and annotations. */
export interface Alert {
  state: string;
  labels: Record<string, string>;
  annotations: Record<string, string>;
}

/** A throwaway monitoring store: its directory, the addresses of its metrics, logs and Grafana, and the authorization Grafana takes. */
export interface Store {
  dir: string;
  metrics: string;
  logs: string;
  grafana: string;
  authorization: string;
}

/** The address of a listening socket, with the port it was given. */
export type ListeningPort = { port: number };

/** A check that holds, or does not, at the time it is asked. */
export type Holds = () => Promise<boolean>;

/** Grafana's answer to a list of its alerts: the alerts it holds. */
export type AlertsAnswer = { data: { alerts: Alert[] } };
