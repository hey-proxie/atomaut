import type { PoolContext } from "../pool/pool-context.types.ts";
import type { PromptOptions } from "../pool/pool-herdr.types.ts";
import type { LastTurn } from "./index.types.ts";

/** What the host file says of the seat: wanted, not wanted, not a ticket host's business, unreadable, or messaging set so that its reader refuses it. */
export type Wanted = Readonly<{ kind: "on" | "off" | "unreadable" }> | Readonly<{ kind: "refused"; why: string }>;

/** The workspace and pane herdr opened for the seat. */
export type OpenedPane = { pane: string; workspace: string };

/** One entry of the shipped roster. */
export type RosterEntry = { name: string; persistent?: boolean; brief?: string; model?: string; effort?: string; autocompact?: number };

/** The shipped roster file, as it is read. */
export type ShippedRoster = { live: RosterEntry[] };

/** The shipped roster's entry for the seat, and the path of its brief. */
export type ShippedSeat = { entry: RosterEntry; brief: string };

/** Runs one herdr call with its command arguments, and answers what herdr printed. */
export type HerdrCall = (commandArguments: string[], options?: PromptOptions) => Promise<string>;

/** The answer of herdr's `agent list`, as far as the seat reads it. */
export type AgentListAnswer = { result?: { agents?: unknown } };

/** One row of herdr's `agent list`, as far as the seat reads it. */
export type AgentListRow = { workspace_id?: unknown; pane_id?: unknown };

/** The model and effort the seat runs on, each only when the host file sets it. */
export type LiaisonTier = { model?: string; effort?: string };

/** The `tickets` block of a host file, as the seat's tier reads it. */
export type TicketsWithTier = { liaison?: { model?: unknown; effort?: unknown } };

/** The `tickets` block of a host file, as the assistant flag reads it. */
export type TicketsWithAssistant = { liaison?: { assistant?: unknown } };

/** One MCP server named by `--mcp-config`. */
export type McpServerConfig = { command: string; args: string[]; env: Record<string, string> };

/** What `--mcp-config` names: the board's own tools, for one host. */
export type LiaisonMcpConfig = { mcpServers: Record<string, McpServerConfig> };

/** What a test's host file holds: a `tickets` block, and the checkout of a project when the host has one. */
export type HostShape = Readonly<{ messaging?: unknown; project?: string }>;

/** What a test's project.json holds. */
export type ProjectShape = Readonly<{ messaging?: unknown }>;

/** What a test asks of a board's seat: the host file's shape, and a promise every herdr call waits for. */
export type BoardSeatOptions = Readonly<{ shape?: HostShape; holding?: Promise<void> }>;

/** The parts of a test's seat that its pool context is built from. */
export type SeatParts = Readonly<{ hostFile: string; herdr: HerdrRun; trusted: string[]; holding: Promise<void> | undefined; now: () => number }>;

/** The parts of a test's seat that its host file and herdr are opened from. */
export type SeatOpening = Readonly<{ shape: HostShape; holding: Promise<void> | undefined; now: () => number }>;

/** A test's herdr: runs one call with its command arguments, and answers what herdr printed. */
export type HerdrRun = (commandArguments: string[]) => string;

/** The listings a test makes herdr fail on, by the number of the listing. */
export type ListingFailures = { listings: number[] };

/** An `agent list` answer of a test's herdr, with the workspace of each agent. */
export type TestAgentListing = { result: { agents: { workspace_id: string }[] } };

/** A `workspace list` answer of a test's herdr, with the label and id of each workspace. */
export type TestWorkspaceListing = { result: { workspaces: { label: string; workspace_id: string }[] } };

/** A test body that runs asynchronously. */
export type AsyncBody = () => Promise<void>;

/** Runs after a test body, however the body ends. */
export type Cleanup = () => void;

/** What a compaction test reads back: the prompts the seat was sent, the writes, and what was said. */
export type SeatCompaction = { writes: string[]; prompts: string[][]; said: string[] };

/** The backticked tool names the brief lists: those that only read, and those that change something. */
export type BriefTools = { reads: string[]; changes: string[] };

/** The last turn a test sets for the seat, held in a box so a test can replace it. */
export type LastTurnHolder = { turn: LastTurn | null };

/** Where a seat is started: the board's pool context, the host file it runs on, and the seat's folder. */
export type SeatPlace = Readonly<{ context: PoolContext; hostFile: string; folder: string }>;

/** What compacting the seat of one board needs: the pool's clock, herdr, the session and folder it runs in, and where a refusal is said. */
export type CompactedSeat = Readonly<{ context: PoolContext; call: HerdrCall; session: string; folder: string; say: (line: string) => void }>;

/** How herdr's agent list is asked: the call, and the session it is asked in. */
export type ListingAsk = Readonly<{ call: HerdrCall; session: string }>;
