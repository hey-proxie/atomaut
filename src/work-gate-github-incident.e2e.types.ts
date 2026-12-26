/** A status page served by a worker thread, with the address it answers on and the call that stops it. */
export type ServedPage = { url: string, stop: () => void };

/** The page a status fetch reads, and the directory its reading file is written into. */
export type StatusPageCase = { url: string; directory: string };

/** A status page that can be stopped, and the reading file a second fetch must not reuse. */
export type StaleReadingCase = { url: string; stop: () => void; file: string };

/** The state a status fetch settles on, with the incident name and the wall time of the call when they are known. */
export type StatusReading = { state: string, name?: string, wallMs?: number };
