/** What this file changes of a laid host file; every other field is carried as it is. */
export type LaidHost = { projects: Array<{ checkout: string }>; stateDir?: string };

/** Takes a laid host out again: removes the fixture host and the checkout it named. */
export type RemoveLaid = () => void;

/** Lays a fixture step: a host, a checkout or a state folder, which the run is then pointed at. */
export type LayStep = () => void;

/** Names the watched files that differ now, each once. */
export type ChangedFiles = () => string[];

/** Changes a laid host file: receives what it declares and returns what it should declare. */
export type AmendLaidHost = (host: LaidHost) => LaidHost;

/** The browser folder a run's Playwright is pointed at under the machine's home. */
export type BrowsersEnvironment = { PLAYWRIGHT_BROWSERS_PATH?: string };

/** Where a named tree is served: the host file that names it and the folder it is made into. */
export type NamedTreeTarget = { hostFile: string; into: string };

/** What a run reports of its reviewer's state: the state it reads and the declaration it was given, when there was one. */
export type ReviewerStateReport = { reviewerState: string; declared?: string };

/** The primary project a laid host names, with every project it declares and its checkout. */
export type LaidProjects = { primary: string; projects: Array<{ id: string; checkout: string }> };
