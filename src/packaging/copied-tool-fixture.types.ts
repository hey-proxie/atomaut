/** A copy of the tool: the entry to run in it, and the environment that makes the copy its own project. */
export type CopiedTool = { entry: string; env: Record<string, string> };

/** The cause declaration of the project: the plugin module its causes are loaded from, when it names one. */
export type CauseDeclaration = { causes?: { module?: string } };

/** The host file a copy is made from, as far as the tests read it: whether it declares a state directory. */
export type StateDirectoryHost = { stateDir?: unknown };

/** The package manifest fields an offline install reads: the tool's runtime dependencies. */
export type DependencyManifest = { dependencies: Record<string, string> };
