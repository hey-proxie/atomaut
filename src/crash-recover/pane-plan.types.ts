/** One row of `herdr agent list`: `agent` is truthy while a process lives in the pane. */
export type HerdrAgent = { name: string; pane_id: string; agent?: string | null; agent_session?: { agent?: string; value?: string } | null };

/** The launch settings a pane is resumed with: its model, effort, and autocompact threshold. */
export type LaunchProfile = { model?: string; effort?: string; autocompact?: number };

/** What the crash recovery does with one pane: resume it, close it, or skip it by name. */
export type PaneAction =
  | { kind: "resume"; name: string; paneId: string; sessionId: string; role: "seat" | "worker"; profile: LaunchProfile }
  | { kind: "close"; name: string; paneId: string }
  | { kind: "skip"; name: string; why: string };

/** The rows of `herdr agent list`, with the launch profiles of the seats and of each worker's last traced turn, which the plan reads. */
export type PlanPaneActionsRequest = { agents: HerdrAgent[]; seatProfiles: ReadonlyMap<string, LaunchProfile>; traced: ReadonlyMap<string, LaunchProfile> };
