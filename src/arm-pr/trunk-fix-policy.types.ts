/** One red run of trunk.yml on main: its id, the sha it ran on, its conclusion, and its page. */
export type RedStreakRun = { id: number; head_sha: string; conclusion: string; html_url: string; };

/** A red streak as read, and whether the streak is known to have ended. */
export type StreakReading = { streak: RedStreakRun[]; ended: boolean; };

/** What became of a granted jump: at the front, behind, unconfirmed, or not jumped. */
export type JumpResult = { kind: "front" | "behind" | "unconfirmed" | "not-jumped", why: string };

/** Whether a pull request may jump the merge queue, and the reason it is given. */
export type JumpDecision = { marked: boolean; grant: boolean; reason: string; };

/** What the pull request body says about a red trunk: nothing, the shas it fixes, or a malformed line. */
export type TrunkFixDeclaration = { kind: "none"; } | { kind: "fixes-trunk"; shas: string[]; } | { kind: "malformed"; detail: string; };
