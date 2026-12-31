import type { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import type { createFakeTracker } from "../../plugins/fakes/tracker.ts";
import type { fakeHerdr } from "../pool/pool-fixture.ts";
import type { createSettledPool } from "../pool-settle/pool-settled-fixture.ts";
import type { Entry } from "../queue/queue-entries-and-outcomes.ts";
import type { createBoard } from "../server.ts";
import type { TicketSettings } from "../settings/index.types.ts";

/** What a test's worktree holds: commits beyond its default branch, `git status` entries, or git's error when it cannot be read. */
export type Worktree = Readonly<{ commits?: number; status?: readonly string[]; broken?: string; onRead?: () => void }>;

export type StoppedBoardOptions = Readonly<{ over: Readonly<Record<string, unknown>> & Partial<Entry>; worktree?: Worktree; repositories?: readonly string[] }>;

export type LazyPool = { pool?: ReturnType<typeof createSettledPool> };

export type BoardParts = Readonly<{
  directory: string;
  settings: TicketSettings;
  source: ReturnType<typeof createFakeTracker>;
  codeHost: ReturnType<typeof createFakeCodeHost>;
  herdr: ReturnType<typeof fakeHerdr>;
  lazy: LazyPool;
  made: ReturnType<typeof createBoard>;
}>;

export type ErrorBody = Readonly<{ error: unknown }>;
