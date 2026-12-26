import type { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import type { FakeRowsWorld } from "../../plugins/fakes/code-host-rows.ts";

/** A pull request that is open, with the files it changes. */
export type OpenPr = { number: number; repo: string; files: string[] };

/** The fake GitHub a case runs against: its rows, its code host, and what it posted and read. */
export type Github = { world: FakeRowsWorld; host: ReturnType<typeof createFakeCodeHost>; posted: () => string[]; commentedRows: () => number[]; queueReads: number[] };

/** What a case sets up on the fake GitHub: its regions, its open pull requests, and the rows queued for reading. */
export type GithubSetup = { regions: Record<number, string[]>; prs: OpenPr[]; queued?: number[] };

/** The reply `startFresh` is parsed from: whether it asks for a fresh start. */
export type StartFreshReply = { startFresh?: boolean };
