/** One worktree to plant in these tests: the folder it sits in, its name, the branch its HEAD names, and the text of its owner file. */
export type PlantedWorktree = { dir: string; name: string; branch: string; owner: string | null; };
