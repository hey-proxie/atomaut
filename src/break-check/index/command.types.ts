/** The shapes of a check as it was asked for: its options, what was found to try, and what it is run with. */
import type { UnitControl } from "../../ticket-mode/jobserver/index.types.ts";
import type { Choice } from "../faults/chosen-faults.types.ts";
import type { Slot } from "../host-share/give-way.types.ts";
import type { Shares } from "../host-share/held-cores.types.ts";
import type { AskKept } from "../host-share/kept-cores.types.ts";
import type { Fault, Say, Tried } from "../index.types.ts";
import type { Linked } from "./copies.types.ts";

export type Options = Readonly<{
  base: string;
  selector: string | null;
  minutes: number;
  memoryBytes: number;
  /** The test command given after `--`, or null for the selector's. */
  command: readonly string[] | null;
  /** The file of the worker's own faults, as it was given, or null. */
  faultsFile: string | null;
  reportName: string | null;
  /** Ignored paths of the checkout to link into each copy, as they were given. */
  links: readonly string[];
  isFresh: boolean;
}>;

/** A checkout with something to try. */
export type Found = Readonly<{
  root: string;
  /** Null when a command was given. */
  selector: string | null;
  options: Options;
  faults: readonly Fault[];
  /** What was chosen of the faults there are, where `faults` are not all of them. */
  choice?: Choice | undefined;
  /** The files the change adds or changes, which a selector's test files are ordered by; none with a command. */
  changed: readonly string[];
  /** The folder the command runs in, from the root; "" for the root. */
  folder: string;
  /** What is linked into each copy. */
  linked: Linked;
  /** The faults file, from the root, which the copies leave out; null when there is none inside the checkout. */
  leftOut: string | null;
  /** What the reader has to know beside the table. */
  notes: readonly string[];
}>;

/** What the faults are tried from, `jobs` at a time, in the suite `slot`. `since` is when the whole run's time started. */
export type Plan = Found & Readonly<{ jobs: number; since: number; slot: Slot }>;

export type CanScope = (properties: readonly string[]) => Promise<boolean>;

export type BreakCheckDependencies = Readonly<{
  cwd: string;
  environment: NodeJS.ProcessEnv;
  print: Say;
  complain: Say;
  /** Whether a scope of its own can be made here with these properties. */
  canScope: CanScope;
  /** The path of this process's own cgroup, or null when it cannot be read; left out, it cannot. */
  cgroup?: () => string | null;
  /** How many cores this process may run on; left out, what the machine says. */
  cores?: () => number;
  control: UnitControl;
  /** Whether a sandbox can be made here for the runs of the tests. */
  canSandbox: SandboxProbe;
  /** How long a suite slot is waited for before the host counts as busy; left out, 3 minutes. */
  slotWaitMs?: number;
  /** How the board is told that the `budget run` this is in keeps its cores; left out, the board is asked over its socket. */
  askKept?: AskKept;
  /** How an elastic lease is asked for its cores. */
  shares?: Shares;
}>;

/** A checkout, and the commit its change is measured from. */
export type Checkout = Readonly<{ root: string; since: string }>;

/** A checkout with a change to check, and what was asked. */
export type Changed = Checkout & Readonly<{ options: Options }>;

export type SandboxProbe = () => Promise<boolean>;

/** What is done while a suite slot is held, to its exit code. */
export type SlotWork = () => Promise<number>;

/** What was found, and what an earlier run settled of it. */
export type Asked = Readonly<{ found: Found; before: readonly Tried[] }>;
