/** A project the host serves: its id, the checkout it is worked in, and the settings root when it names one. */
export type HostProject = { id: string, checkout: string, settings?: string };

/** One entry of the `projects` list as written, with its index, the ids read before it and the file it came from. */
export type ProjectEntryLookup = { entry: unknown; index: number; seen: Set<unknown>; source: string; };
