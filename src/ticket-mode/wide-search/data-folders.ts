/** The folders at a repository's top that hold a run's captured data (HEY-159, HEY-482): search tools skip them, and the hook refuses a search that starts at one. */
export const DATA_FOLDERS: readonly string[] = ["results", "captures"];
