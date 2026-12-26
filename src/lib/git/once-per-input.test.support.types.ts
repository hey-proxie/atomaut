/** What `oncePerInput` starts: the program, called with one distinct input. */
export type OncePerInputRun<Input extends unknown[], Result> = (...input: Input) => Result;

/** The result one distinct input got, kept for every test that reads it. */
export type KnownResult<Result> = { result: Result };
