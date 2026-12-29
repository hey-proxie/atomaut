import type { TicketSource } from "../../plugins/contracts/tracker.types.ts";
import type { createFakeTracker } from "../../plugins/fakes/tracker.ts";
import type { fakeHerdr } from "../pool/pool-fixture.ts";
import type { createSettledPool } from "../pool-settle/pool-settled-fixture.ts";
import type { SavingStore } from "../queue-store/store.types.ts";
import type { TicketSettings } from "../settings/index.types.ts";
import type { heldBoard } from "./held-plans.test.support.ts";

/** What a held board is made with: the plan its planner writes, whether it plans a batch, the ticket's description, what the model answers in turn (the last one repeats), and what happens at an attach and while the model is asked. */
export type HeldBoardOptions = Readonly<{ plan?: string; batch?: boolean; description?: string; verdicts?: readonly ("stands" | "amend" | "unreadable" | "fails")[]; attach?: () => void; whileAsked?: () => unknown }>;

/** The fakes and folders a held board is made of. */
export type HeldWorld = Readonly<{ options: HeldBoardOptions; batch: boolean; root: string; settings: TicketSettings; keys: readonly string[]; tracker: ReturnType<typeof createFakeTracker>; attachments: Record<string, string>;
  prompts: string[]; status: Map<string, string>; herdr: ReturnType<typeof fakeHerdr>; queuePath: string; source: TicketSource; judge: (prompt: string) => Promise<{ status: number; stderr: string; stdout: string }> }>;

/** The board's queue and pool, which a restart replaces, and the folder of the planning run. */
export type BoardState = { store: SavingStore; pool: ReturnType<typeof createSettledPool>; runDirectory: string };

/** A change of the ticket's description. */
export type TextChange = (text: string) => string;

/** A held board, as a test is handed it. */
export type HeldBoard = Awaited<ReturnType<typeof heldBoard>>;

/** A board a test's seam reaches once it is made, and what that seam started. */
export type Late = { made?: HeldBoard; landed?: Promise<unknown> };

/** A case of a held plan that is amended without asking the model. */
export type AmendedCase = Readonly<{ name: string; change: (made: HeldBoard) => Promise<unknown>; words: RegExp }>;

/** A case of a run that holds no plan. */
export type UnheldCase = Readonly<{ name: string; change: (made: HeldBoard) => void }>;

/** An outcome, as far as a test reads its reason. */
export type Reasoned = Readonly<{ kind: string; reason?: string }>;
