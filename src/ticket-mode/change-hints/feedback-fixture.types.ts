import type { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";

/** What a finished run holds: its pull request's repository, the run's plan paths, a second repository it has a pull request in, and the branch it is stacked on. */
export type RunGiven = Readonly<{ repo: string; paths?: readonly string[]; alsoIn?: string; stackedOn?: string }>;

export type Host = ReturnType<typeof createFakeCodeHost>;
