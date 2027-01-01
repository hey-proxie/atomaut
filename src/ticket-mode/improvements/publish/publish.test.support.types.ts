import type { PullState } from "../../../plugins/contracts/code-host-rows-facts.types.ts";
import type { Trial } from "../../../ticket-eval/results.types.ts";
import type { Board } from "../sources.types.ts";
import type { CodeHost, DraftTree, PublishDependencies } from "./publish.types.ts";

/** The pull requests a fake code host holds, by their branch. */
export type HeldPulls = Map<string, PullState[]>;

export type FakeHost = Readonly<{ codeHost: CodeHost; calls: string[][]; pulls: HeldPulls }>;

export type Checkout = Readonly<{ source: string; origin: string }>;

export type StandInWorld = Readonly<{ board: Board; id: string; host: FakeHost; done: string[]; tree: DraftTree; dependencies: PublishDependencies }>;

export type PublishWorld = Readonly<{ board: Board; id: string; source: string; origin: string; host: FakeHost; dependencies: PublishDependencies }>;

/** What is made of a file's text. */
export type Change = (text: string) => string;

/** A file of a proposal's folder, and what is made of its text. */
export type Rewrite = Readonly<{ name: string; change: Change }>;

/** What is asserted while a file is rewritten. */
export type Check = () => Promise<void>;

export type TrialChange = (trial: Trial) => Partial<Trial>;
