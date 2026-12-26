import type { Git } from "../worktree-ready/index.types.ts";
import type { CheckoutRecord } from "./record.types.ts";
import type { ProjectCheckout } from "./projects.types.ts";

/** What a command run in a checkout gave: its exit status (null when it could not be ended cleanly) and its output. */
export type CommandOutcome = { status: number | null; output: string };

/** The seams of the pass: git in a checkout, a command run in one (its exit status and output), the clock, the projects of the host file, and where a line goes. */
export type MoverDependencies = Readonly<{
  git: Git;
  run: (cwd: string, argv: readonly string[]) => Promise<CommandOutcome>;
  now: () => number;
  projects: () => readonly ProjectCheckout[];
  say: (line: string) => void;
  toolRoot: string;
  nodePath: string;
}>;

/** The pass for the clone-install sweep: it settles when every project has been gone through. */
export type CheckoutPass = () => Promise<void>;

/** A project that declares a `beforeTick`. */
export type DeclaredMover = ProjectCheckout & Readonly<{ beforeTick: string }>;

/** A checkout's fetched ref, and the record with the fetch kept. */
export type FetchedCheckout = { ref: string; record: CheckoutRecord };

/** What the stand-in command answers for one run in a test: its exit status and its output. */
export type ScriptedRun = { status: number; output: string };

/** What a test changes in the seams of the pass: the declared command (`beforeTick`), the clock (`now`), and the runs the stand-in answers in turn. */
export type MoverOverrides = Readonly<{ beforeTick?: string | "none"; now?: number; results?: ScriptedRun[] }>;

/** The seams a test made, with the commands the stand-in ran and the lines the pass said. */
export type MoverFixture = { dependencies: MoverDependencies; runs: string[]; said: string[] };
