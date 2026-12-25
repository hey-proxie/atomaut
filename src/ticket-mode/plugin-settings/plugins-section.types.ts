/** The part of a plugin's entry the page's words read. */
export type Described = Readonly<{ name: string; version: string; contract: string; state: string; where: string; description: string }>;

/** The slice of a plugin's entry that says which settings are its own and whether it runs. */
export type Owner = Readonly<{ installed: boolean; enabled: boolean; settingKeys: readonly string[] }>;

/** What a concern with no plugin running says: the sentence, and the commands that add or enable a plugin. */
export type EmptyConcern = Readonly<{ text: string; commands: readonly string[] }>;

/** What an action did, as the page says it: the sentence it answered, and the lines saying when it is in force. */
export type ActionOutcome = Readonly<{ said: string; inForce: readonly string[] }>;
