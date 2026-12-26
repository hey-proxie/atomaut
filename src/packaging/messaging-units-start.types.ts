/** A scratch HOME, the scratch project under it, and the host file that names the project: the host the units are rendered for. */
export type Scratch = { home: string; project: string; hostFile: string };

/** What starting a rendered unit as a child process reported: where it ran, what it ran, its environment and its outcome. */
export type Started = { workingDirectory: string; execStart: string; env: Record<string, string>; status: number | null; stdout: string; stderr: string };
