/** How a test's pull request ends: merged or closed, and the size of the plan its body names. */
export type PullEnd = Readonly<{ state: "merged" | "closed"; of?: number }>;
