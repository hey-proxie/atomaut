/** One shelving the gate computed, resolved to its pull request: the shelved row, the pull request's display name, and the rows its body declares it closes. */
export type Shelving = { shelved: number; pr: string; closes: number[] };
/** `path` runs from the row the pull request closes to the shelved row, each hop waiting on the next: `[4575, 4514, 4516]`. */
export type Deadlock = { shelved: number; pr: string; path: number[] };
/** Gives the open rows a row waits on. */
export type BlockersOf = (row: number) => number[];
/** The inputs of the walk that finds a deadlock path for one shelving. */
export type DeadlockPathInput = { shelved: number; closes: number[]; blockersOf: BlockersOf };
/** The inputs of one step of the walk: the row being expanded and the state the walk shares. */
export type NoteBlockersInput = { row: number; to: number; via: Map<number, number | null>; queue: number[]; blockersOf: BlockersOf };
/** The inputs of noting one blocker of a row during the walk. */
export type NoteBlockerInput = { row: number; blocker: number; to: number; via: Map<number, number | null>; queue: number[] };
/** A cycle as the tick read it. `repo` is the keyed tracker the shelved row is in (absent for the home tracker's); `holder` is the session holding the pull request, `null` when none is known; `files` is the overlap B4 named, when its reason did. */
export type Sighting = Deadlock & { repo?: string; holder: string | null; files?: string };
/** A cycle standing across ticks. `woke` is the session its first sighting was put to (`null` when nobody was known to hold the pull request, which goes straight to the escalation, so `escalated` starts true). */
export type DeadlockEpisode = { shelved: number; pr: string; repo?: string; since: number; woke: string | null; escalated: boolean };
/** A cycle that was read on one tick and not on the next. `minutes` runs from the first tick that read it to the first that did not, so it can exceed the time it stood by up to one tick. */
export type BrokenDeadlock = { key: string; shelved: number; pr: string; since: number; minutes: number; escalated: boolean };
/** What the tick must do about one cycle: wake its holder, or escalate it. */
export type DeadlockMove =
  | { kind: "wake-holder"; deadlock: Sighting; holder: string; since: number }
  | { kind: "escalate"; deadlock: Sighting; woke: string | null; since: number };
/** The episodes the tick leaves, the moves it asks for, and the cycles it saw broken. */
export type AdvanceDeadlocksResult = { episodes: Record<string, DeadlockEpisode>; moves: DeadlockMove[]; broken: BrokenDeadlock[] };
/** What one cycle read this tick does to the episodes: the episode it leaves under its key, and the moves it asks for. */
export type EpisodeStep = { key: string; episode: DeadlockEpisode; moves: DeadlockMove[] };
/** The inputs of advancing one cycle against the last tick's episodes. */
export type AdvanceEpisodeInput = { deadlock: Sighting; previous: Record<string, DeadlockEpisode>; episodes: Record<string, DeadlockEpisode>; now: number };
/** The inputs of opening an episode for a cycle no tick has read before. */
export type OpenEpisodeInput = { key: string; deadlock: Sighting; now: number };
/** The inputs of escalating a cycle that was read on the last tick and has had its wake. */
export type EscalateEpisodeInput = { key: string; deadlock: Sighting; prior: DeadlockEpisode };
