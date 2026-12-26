/** A row the fake code host holds in these tests: its number, state, title, body and labels. */
export type RowState = { number: number; state: "OPEN" | "CLOSED"; title: string; body: string; labels: string[] };

/** The merged pull request a fake world is built around: its body, the branch it merged from, and the rows GitHub resolved as its closes. */
export type MergedPrFixture = { body: string; headRefName: string; resolved?: number[] };

/** The sink a redirected console line is handed to. */
export type LogSink = (...parts: unknown[]) => void;

/** The function that puts `console.log` back the way it was. */
export type RestoreLog = () => void;

/** The work whose console lines are silenced, which returns what it returns. */
export type SilencedRun<T> = () => T;
