/** The environment variables a run is made with: each name's value, or none when it is unset. */
export type Environment = Readonly<Record<string, string | undefined>>;
