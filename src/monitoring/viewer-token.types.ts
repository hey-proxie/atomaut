/** The answer to a request for a new service-account token: its key. */
export type TokenAnswer = { key: string };

/** The service accounts a search of Grafana finds, each with its id and name. */
export type ServiceAccountSearch = { serviceAccounts: { id: number; name: string }[] };

/** A service account, by its id. */
export type ServiceAccount = { id: number };

/** A service account the stand-in Grafana of the tests has made, with its role. */
export type StandInAccount = { id: number; name: string; role: string };

/** What the board asks Grafana to make: a service account's name and role. */
export type AccountRequest = { name: string; role: string };

/** The address a stand-in Grafana listens on, with the port it was given. */
export type ListeningAddress = { port: number };

/** A stand-in server that can be closed. */
export type ClosableServer = { close: () => void };
