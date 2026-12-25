/** A case of a table: it has at least a name, which titles its test. */
export type NamedCase = { name: string };

/** The body of one case's test, which gets only the case. */
export type CaseBody<C> = (testCase: C) => void | Promise<void>;

/** The call that makes one test: a title, its options, and its body. */
export type CaseRegister = (name: string, options: { skip: boolean | string }, run: () => void | Promise<void>) => void;

/** The options of a case table: its title, its cases, what each case runs, and how it is skipped and registered. */
export type EachOptions<C extends NamedCase> = { title: string; cases: readonly C[]; body: CaseBody<C>; skip?: boolean | string; register?: CaseRegister };

/** A case as a test of the registration records it: its title and what its skip option was. */
export type RegisteredCase = { name: string; skip: unknown };
