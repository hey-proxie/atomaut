/** The seams a searching port is given by its test. */
export type SearchingGiven = Readonly<{ tree: string; stateDirectory?: string; makeTree?: () => void; uncommitted?: string[]; heads?: Map<string, string>; refusal?: string; unreadable?: Set<string> }>;
