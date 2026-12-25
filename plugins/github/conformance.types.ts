/** A claim's commit status as the fake GitHub keeps it: its id, its context, when it was created and its description. */
export type ClaimStatus = { id: number; context: string; created_at: string; description: string };

/** What the fake GitHub answers a `gh` call with: its exit status, what it printed and what it said on stderr. */
export type GhAnswer = { status: number; stdout: string; stderr: string };
