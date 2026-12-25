/** A fake herdr client: runs one argument list and returns its output. */
export type FakeHerdr = { run: (arguments_: string[]) => string };

/** The answer a workspace create gives, and the stop that ends it. */
export type CreateAnswer = { answer: "fake" | "cut" | "refused" | "stopped"; stop: () => void };

/** An execution error that may carry stderr text. */
export type ExecFailure = { stderr?: unknown };
