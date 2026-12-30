/** Where the tree's `node_modules` is, and the workspace links it may hold. */
export type StaleLinksWhere = { modules: string; packagesDirs: string[]; };

/** What the tree still names: its packages by name, and the registry entries kept. */
export type StaleLinksKept = { wanted: Map<string, string>; kept: string[]; };

/** Whether a name under a scope is linked. */
export type IsLinkedChild = (child: string) => boolean;

/** Where the tick's checkout keeps its `node_modules`, the tree's, and the workspace links. */
export type ThirdPartyLinks = { primary: string; modules: string; packagesDirs: string[]; };
