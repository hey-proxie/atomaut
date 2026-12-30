/** One top-level statement of a module, as the closure walk reads it: the names it uses, and whether it is the entry guard or a function. */
export type StatementFacts = { identifiers: string[], isGuard: boolean, functionName: string | null, isFunction: boolean };
