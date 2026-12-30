/** The claims each copy of the out-of-release rule is missing, and whether the milestone's copy could be read at all. */
export type GuidanceDrift = { readable: boolean; missingFromDoc: string[]; missingFromMilestone: string[]; };
