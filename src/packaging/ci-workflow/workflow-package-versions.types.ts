/** The parts of package.json that declare packages. */
export interface DeclaredDependencies { dependencies?: Record<string, string>; devDependencies?: Record<string, string>; optionalDependencies?: Record<string, string> }

/** A parsed workflow file: its file name and what YAML made of it. */
export type WorkflowFile = Readonly<{ file: string; document: unknown }>;

/** One scalar of a workflow: the job it is in (absent outside `jobs`), the key it is under, and its text. */
export type Scalar = Readonly<{ job?: string; key: string; text: string }>;
