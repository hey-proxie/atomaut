/** A finding as it is compared: its title, the runs that found it, whose own tickets never cover it, and the titles held beside it, which say how common each word is. */
export type Compared = Readonly<{ title: string; runKeys: readonly string[]; heldTitles: readonly string[] }>;
