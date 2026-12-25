/** A fixture project in a new folder: its `dir`, and `restore`, which leaves it and removes it. */
export type FixtureProject = { dir: string; restore: () => void };
