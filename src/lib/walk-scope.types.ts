import type * as childProcess from "node:child_process";
import type * as fs from "node:fs";
import type { existsSync, readFileSync, realpathSync, statSync } from "node:fs";
import type * as fsPromises from "node:fs/promises";
import type { Module } from "node:module";
import type nodeTest from "node:test";

/** Records one call of an observed function, from the call's arguments. */
export type CallRecorder = (arguments_: unknown[]) => void;

/** A function the observer wraps: it hands on whatever arguments it is given. */
export type ObservedFunction = (...given: unknown[]) => unknown;

/** Receives an observed call's answer with its arguments: `undefined` as the answer when the call threw. */
export type AnswerRecorder = (arguments_: unknown[], result: unknown) => void;

/** The builtins whose functions the observer replaces by name. */
export type ObservedOwner =
  | typeof fs | typeof fsPromises | typeof childProcess | typeof nodeTest | typeof Module | NodeJS.Process;

/** A function to observe: the object that holds it, its name there, and what to record of each call (and, given `after`, of its answer). */
export type Observation = readonly [owner: ObservedOwner, name: string, record: CallRecorder, after?: AnswerRecorder];

/** The recorders of the read, list and glob functions of one owner. */
export type ObservationHandlers = { read: CallRecorder; list: CallRecorder; glob: CallRecorder };

/** The observer's state, shared by every copy of this module: the reads seen so far, and the functions it wrapped. */
export type WalkScopeState = { observedReads: Set<string>; originals: Originals; };

/** The `fs` functions as they were before the observer wrapped them. */
export type Originals = { realpath: typeof realpathSync.native; exists: typeof existsSync; stat: typeof statSync; readFile: typeof readFileSync };

/** The arguments of a call that threw, and the recorder that is told of it. */
export type ThrowReport = { args: unknown[]; after: AnswerRecorder };

/** The options a spawn or exec was given: its working directory, its environment, and whether it runs through a shell. */
export type SpawnOptions = { cwd?: unknown, env?: unknown, shell?: unknown };

/** The options of a git command line or a glob: the working directory it runs from. */
export type CwdOption = { cwd?: unknown; };

/** The options of a command line: its working directory and its environment. */
export type CommandOptions = { cwd?: unknown; env?: unknown; };

/** The environment a spawn or exec was given. */
export type EnvironmentOption = { env?: unknown; };

/** The parts of a git run from outside the checkout: where it runs, its redirects, and its arguments after its own options. */
export type GitRunParts = { where: string; redirects: string[]; rest: string[]; };

/** The parent module a `require` was made from, as far as the observer reads it: its file name. */
export type ModuleParent = { filename?: unknown };

/** Work whose reads are collected while it runs. */
export type TrackedWork = () => unknown;
