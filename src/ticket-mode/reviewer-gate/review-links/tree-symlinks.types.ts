/** A link to follow for a workspace link: the link, the directories workspace links lead into, and how many links may still be followed. */
export type LinkSearch = { link: string; packagesDirectories: string[]; hops: number; };
