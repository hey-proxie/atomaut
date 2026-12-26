/** A test body that runs against a fresh temporary root, which the caller removes afterwards. */
export type RootRunner = (root: string) => void;

/** A route the wrapper test expects: the environment it runs with, and the config directory it must name. */
export type RouteExpectation = { what: string; env: Record<string, string>; config: string };

/** A tracked file that reaches a `gh` spawn through its imports, and the file holding that spawn. */
export type SpawnReach = { file: string; hit: string };
