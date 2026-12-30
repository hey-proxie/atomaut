/** What a test's stub `run` answers with its data: whether `gh` exits non-zero with the answer (as it does when GitHub could not read one repository). */
export type AnsweringOptions = { failing?: boolean };

/** What a test's listed repository is made with: whether it is archived, its ruleset's rule types, whether it requires `gate`, its enforcement, and its auto-merge and arm flags. */
export type ListedOptions = { archived?: boolean; rules?: string[]; gate?: boolean; enforcement?: string; autoMerge?: boolean; arm?: boolean };
