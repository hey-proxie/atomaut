import type { Unreadable } from "../../lib/unreadable.types.ts";
import { type WorkflowRunBrief } from "../../plugins/contracts/code-host.ts";

/**
 * A workflow stuck on an event: its path and name, the event, how many of its newest runs on it ended `startup_failure` in a row (`streak`, at least {@link STUCK_AFTER}), the oldest of them (`first`, the first failing run the
 * reads saw) and the newest.
 */
export type StuckWorkflow = Readonly<{ workflow: string; name: string; event: string; streak: number; first: WorkflowRunBrief; newest: WorkflowRunBrief }>;

/**
 * What a workflow file declares, by its path: the events its `on:` names, `"missing"` when the file is gone from the default branch, or why that could not be told (the read failed, or the text does not parse).
 * A path with no entry is one nobody asked about. Unreadable and no entry are both "could not tell".
 */
export type DeclaredEvents = ReadonlyMap<string, DeclaredIn>;

/** What one workflow file declares: its events, `"missing"` when it is gone, or why that could not be told. */
export type DeclaredIn = ReadonlySet<string> | "missing" | Unreadable;

/** Sets up a test's workflow. */
export type WorkflowSetup = () => void;

/** The dependencies of a package file, as a test writes them. */
export type PackageDependencies = { dependencies: Record<string, string>; devDependencies: Record<string, string> };

/** A workflow and the event that triggers it. */
export type WorkflowTrigger = { workflow: string; event: string };
