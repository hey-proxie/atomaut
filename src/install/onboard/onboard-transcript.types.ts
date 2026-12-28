import type { PassThrough, Writable } from "node:stream";

import type { onboard as Onboard } from "../onboard.ts";
import type { clackPrompts as ClackPrompts } from "../prompts.ts";
import type { Prompts } from "../prompts.types.ts";
import type { Screen } from "../screen-fixture.ts";

/** A flow that did not reach its end: the error says why, and `screen` what the screen showed until then. */
export type TranscriptFailure = Error & Readonly<{ screen: string }>;

/** The command's exit code and what it prints: the two paths on stdout, or why it could not on stderr (`refused`). */
export type TranscriptResult = Readonly<{ code: number; out: string; refused?: true }>;

/** The machine a flow runs as: its platform and CPU. */
export type Machine = Readonly<{ platform: NodeJS.Platform; arch: string }>;

/** A machine with the scratch home that holds every file its flow reads and writes, and whether that home is still there: a flow that outlives its run writes nothing. */
export type World = Machine & Readonly<{ home: string; open: () => boolean }>;

/** What a person sees and types on: the keys go in at `input`, the drawing comes out at `output` and is read back off `screen`, and the real `prompts` run on the first two. */
export type Terminal = Readonly<{ input: PassThrough; output: Writable; screen: Screen; prompts: Prompts }>;

/** The two modules that draw with `@clack/prompts`, loaded by `loadFlow`. */
export type FlowParts = Readonly<{ onboard: typeof Onboard; clackPrompts: typeof ClackPrompts }>;

/** A running `onboard()`: `ended` says whether it has returned or thrown, and `failure` is what it threw, or undefined. */
export type Flow = Readonly<{ ended: () => boolean; failure: () => unknown }>;

/** A program a plugin's step runs: its name, its arguments, and what it was given on standard input. */
export type Program = Readonly<{ file: string; args: readonly string[]; input: string | undefined }>;

/** A wait for a question on the screen: how long it has waited, and what it expects. */
export type KeepWaiting = { waited: number; expected: string };

/** A question the flow asks and the keys that answer it. */
export type AskedQuestion = { question: string; keys: readonly string[] };

/** What the bun step of the flow reports: where bun is, and whether this run installed it. */
export type EnsuredBun = { path: string; installed: boolean };

/** A flow run with the temp directory it is given, as a test runs one. */
export type FlowInTemporary = (temporary: string) => Promise<unknown>;

/** How a flow run in a temp directory ended, and what was left in that directory. */
export type LeftInTemporary = { failure: unknown; left: string[] };

/** A flow with no arguments, as the temp directory test runs one. */
export type TemporaryFlow = () => Promise<unknown>;

/** How the command ended when a test ran it: its status, and what it printed on each stream. */
export type RefusedRun = { status: number | null; stdout: string; stderr: string };
