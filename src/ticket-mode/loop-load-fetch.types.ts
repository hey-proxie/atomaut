// @ts-check
/** What the child process prints: the status and body of the tracker's transport and of the global `fetch`, the loopback body, the two status codes of the requests made with options and over plain http, and the time taken. */
export type FetchProbeReport = {
  tracker: [number, string];
  global: [number, string];
  loopback: string;
  viaOptions: number;
  plain: number;
  ms: number;
};
