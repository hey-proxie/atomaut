import type { RowRef } from "../answers.types.ts";
import type { Ledger } from "../ledger/record.types.ts";
import type { runCommand } from "../ledger/record-program.ts";

/** One run of `pnpm run prompt:session`: its arguments, its input, its directory and its environment. */
export type Invocation = { args: string[]; input: string; cwd: string; env: Record<string, string | undefined> };

/** What one run gave back: its exit status, what it printed, and any error that stopped it. */
export type Ran = { status: number | null; stdout: string; stderr: string; error?: Error };

/** A condition a `Waiting-for:` line names, by its state. */
export type WaitCondition = { state: string };

/** `wait-condition.ts`'s `parseWaits`. */
export type ParseWaits = (text: string) => WaitCondition[];

/** Runs one invocation of `prompt:session`, and gives what it returned. */
export type InvocationRunner = (invocation: Invocation) => Ran;

/** The collaborators of `main`: the runCommand dependencies, and the gate's parser and the command runner to use in place of the defaults. */
export type AskCeoMainDependencies = Partial<Parameters<typeof runCommand>[0]["deps"]> & { parseWaits?: ParseWaits; run?: InvocationRunner; };

/** What the asker is built from: the ledger, the gate's parser, the runner, the checkout and the environment. */
export type AskerDependencies = { ledger: Ledger; parseWaits: ParseWaits; run: InvocationRunner; cwd: string; env: Record<string, string | undefined>; };

/** One question to ask: the row it is about, the message it answers and its text. */
export type AskRequest = { row: RowRef; ref: string; text: string; };

/** The fields the order's text is written from: the message, the row, the question and who sent it. */
export type OrderTextFields = { ref: string; row: RowRef; text: string; from?: string; };

/** What loading the gate gave: its parser, or the reason it could not be loaded. */
export type GateLoad = { parseWaits: ParseWaits; } | { reason: string; };

/** What a runner that ran to an end gave back, as far as a test says it. */
export type AnsweredRan = Partial<{ status: number; stdout: string; stderr: string }>;

/** The options of a test run of the command: the project's messaging, the caller's environment and stdin, the ledger's lines and what the runner returns. */
export type CommandRunOptions = { messaging?: boolean; env?: Record<string, string | undefined>; stdin?: string; inbound?: boolean; ran?: AnsweredRan; crash?: Error; };

/** The body of a test: a function that runs its checks, and may wait for them. */
export type TestBody = () => void | Promise<void>;
