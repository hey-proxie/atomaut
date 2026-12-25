export type Call = Readonly<{ verb: string; units: string[] }>;

export type Environment = Readonly<Record<string, string | undefined>>;

/** How one manager's arguments are read: its verbs that change nothing, its flags whose value is the next argument, and the unit a plain argument names, or null for none. */
export type Grammar = Readonly<{ reads: ReadonlySet<string>; valued: ReadonlySet<string>; unitOf: (word: string) => string | null }>;


/** Answers the service-manager guard's refusal for a command's words in an environment, or null when it allows them. */
export type ServiceManagerAsk = (words: string, environment?: Record<string, string>) => string | null;

/** A call the service-manager guard is asked about: the file and program it starts as, its arguments, the sudo it runs behind and its grammar. */
export type ExemptCall = Readonly<{ file: string; program: string; commandArguments: readonly string[]; sudo: SudoCommand | null; grammar: Grammar; environment: Environment }>;

/** A command run under sudo, split into the program and the arguments it runs with. */
export type SudoCommand = { program: string; rest: string[] };
