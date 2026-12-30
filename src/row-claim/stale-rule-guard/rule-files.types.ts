/** Lists a file's local imports, as the closure walks them. */
export type ImportsReader = (file: string) => string[];

/** The options of the rule closure: the reader of a file's imports, injectable for a test. */
export type RuleClosureOptions = { imports?: ImportsReader; };
