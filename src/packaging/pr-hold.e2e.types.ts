/** The state the stub `gh` keeps: `repoLabels`, when given, is the set of labels the repository HAS: `pr edit --add-label` of any other answers "not found", as `gh` does. */
export type HoldStubState = { labels: string[], failAdd?: boolean, failRemoveOf?: string, repoLabels?: string[], failCreate?: boolean };

/** The stub's state file after the CLI ran, with what the stub wrote into it. */
export type HoldStubFinalState = { labels: string[]; comments?: string[]; repoLabels?: string[]; descriptions?: Record<string, string> };
