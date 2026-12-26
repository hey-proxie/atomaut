/** What a pull request is to the armer that runs beside the project's own arming job. `labels` are names or `{ name }` objects (`gh pr list --json labels` gives the second); `armed` is {@link armedFromApi}'s answer, read apart because `gh pr list` has no merge-queue field. */
export type OutsideArmPr = { number: number; state?: string; isDraft?: boolean; baseRefName?: string; isCrossRepository?: boolean; reviewDecision?: string | null; labels?: Array<string | { name: string; }>; };

/** What the outside home does with one pull request, and why. */
export type OutsideArmVerdict = { act: "arm" | "ready-and-arm" | "leave"; why: string; };
