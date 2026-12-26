/** What `refuseUnknownFlags` is told about its caller: the entry URL, the arguments to check and the command's name. */
export type RefuseUnknownFlagsOptions = { entry: string; argv?: string[]; command?: string };

/** The position in the typed flag and the known flag name that one step of `distance` compares. */
export type DistanceStep = { known: string; typedIndex: number };
