/**
 * The types of `stages.ts`.
 */

/** One rstest run: the checkout, the files it runs, its environment and the file descriptor its output goes to. */
export type RstestSpawn = { root: string; files: readonly string[]; env: NodeJS.ProcessEnv; out: number };

/** What the stages after the lint wait for, by name. */
export type Waits = { typecheck: string[]; later: string[] };
