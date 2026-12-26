/** Where the resolver looks for `typescript`: the project directory it is asked from, when there is one. */
export type TypescriptLookup = { from?: string };

/** The `typescript` the resolver found, identified by its version. */
export type FoundTypescript = { version: string };

/** The resolver's entry point: asked from a project, it returns the `typescript` that project gets. */
export type ResolveTypescript = (where?: TypescriptLookup) => FoundTypescript;
