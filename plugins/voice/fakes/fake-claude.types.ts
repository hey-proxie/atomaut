/** A process the fake `claude` was started as: its program file, and its arguments. */
export type Started = { file: string; args: readonly string[] };

/** A message the front writes to `claude`, as stream-json: its content is the text said. */
export type UserEvent = { message: { content: string } };
