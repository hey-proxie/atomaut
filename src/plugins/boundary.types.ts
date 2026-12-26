export type Found = Readonly<{ specifier: string; typeOnly: boolean; at: string }>;

/** A vocabulary the boundary test checks for, as a pattern and the names it covers. */
export type Vocabulary = Readonly<{ pattern: RegExp; names: string }>;

/** A plugin's package.json as the boundary test reads its tooling skills. */
export type PluginManifest = { agentOrg: { tooling: { skills: string[] } } };
