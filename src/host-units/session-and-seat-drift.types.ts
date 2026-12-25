/** A worker's engineer instance, named for its row: the key of the tracker the row is in, which is empty for the first tracker, and the row's number. */
export type WorkerInstance = { key: string; number: number; };

/** A declared model as the org's table names it, which only its id is read from here. */
export type DeclaredModelEntry = { id: string; };

/** The models a session is expected on, and where that expectation came from: the org's, a worker's, a tier's or a roster entry's. */
export type ExpectedModels =
  | { ids: string[]; source: "org" }
  | { ids: string[]; source: "worker" }
  | { ids: string[]; source: "tier"; row: number }
  | { ids: string[]; source: "roster"; declaredAs: string };

/** The expectation a roster entry gives a worker's session. */
export type RosterExpectation = Extract<ExpectedModels, { source: "roster" }>;

/** A reader of the keys of the trackers the project declares. */
export type TrackerKeysReader = () => readonly string[];
