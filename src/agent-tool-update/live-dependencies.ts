/**
 * The run's seams as this host has them. The seams that need a project are imported inside {@link liveDependencies}, so a test that injects them resolves no project.
 */
import { dirname, join } from "node:path";

import type { Dependencies } from "../agents/agent-tool-update.types.ts";
import { FAILURE_LEDGER_FILE, recordFailures } from "../failures/failure-ledger.ts";
import type { FailureEvent } from "../failures/failure-ledger.types.ts";
import { flagValue } from "../lib/cli-flags.ts";
import type * as workerProfileModule from "../worker-profile.ts";
import { hostSeams } from "./host-seams.ts";
import { describe } from "./host-seams/cause-words.ts";
import { smokeEntryOf } from "./host-seams/tool-names.ts";
import type { SmokeKind, SmokeRaw, Tool } from "./index.types.ts";
import type { ProfileKinds } from "./live-dependencies.types.ts";

/**
 * The real {@link Dependencies}: the profile's own launch arguments, the wake ledger's directory and the pane-prompt reader come from the modules that own them, loaded here.
 * The launch arguments are a real seat's: the first cause whose profile is this product's, with `ready-row-unclaimed` first for the worker, so a dialog the posture flags raise is the dialog a spawned seat meets.
 * @param argv the command's arguments, after the program name
 */
export async function liveDependencies(argv: string[]): Promise<Dependencies> {
  const seams = hostSeams();
  const worker = await import("../worker-profile.ts");
  const handoffQueueModule = await import("../ticket-mode/seat-prompt/handoff-queue.ts");
  const panePromptModule = await import("../wake/org-health-tick-readings.ts");
  return {
    ...seamsDependencies(seams, argv, worker),
    ...recordAndClockDependencies(ledgerFile(handoffQueueModule.ledgerPathFrom(argv))),
    dialogOf: panePromptModule.promptOnScreen,
  };
}

/**
 * The host's seams as the run's {@link Dependencies}, with the claude pin the command was given and the smoke start's launch arguments.
 * @param seams the host's seams
 * @param argv the command's arguments, after the program name
 * @param worker the worker profile module, which names a seat's launch arguments
 */
function seamsDependencies(seams: ReturnType<typeof hostSeams>, argv: string[], worker: typeof workerProfileModule) {
  return {
    installed: seams.installed,
    targets: () => seams.targets(flagValue(argv, "claude") ?? undefined),
    working: seams.working,
    pinDaemonReading: seams.pinDaemonReading,
    pinDaemon: seams.pinDaemon,
    move: (tool: Tool, to: string) => seams.move(tool, to),
    revert: seams.revert,
    smoke: (kind: SmokeKind) => smokeRaw(seams, kind, worker),
  };
}

/**
 * One smoke start of the host's seams, or the refusal to open its pane when the launch arguments cannot be read.
 * @param seams the host's seams
 * @param kind the seat kind to smoke-start
 * @param worker the worker profile module, which names a seat's launch arguments
 */
function smokeRaw(seams: ReturnType<typeof hostSeams>, kind: SmokeKind, worker: typeof workerProfileModule): SmokeRaw {
  try {
    return seams.smoke(kind, launchArgumentsOf(smokeEntryOf(kind).product, worker));
  } catch (error) {
    return { opened: false, why: describe(error) };
  }
}

/**
 * The arguments a real seat of `product` is started with: the first cause whose profile is that product's, with `ready-row-unclaimed` first for the worker.
 * @param product the product whose seat is started
 * @param worker the worker profile module
 */
function launchArgumentsOf(product: "codex" | "claude", worker: typeof workerProfileModule): string[] {
  const profiles = worker.PROFILES as ProfileKinds;
  const cause = (product === "claude" && profiles["ready-row-unclaimed"]?.kind === "claude" ? "ready-row-unclaimed" : undefined)
    ?? Object.keys(profiles).find((name) => profiles[name].kind === product);
  if (cause === undefined) throw new Error(`no cause declares a ${product} profile, so there is no launch to smoke-start`);
  const profile = worker.profileFor(cause);
  if ("refusal" in profile) throw new Error(profile.refusal);
  return worker.agentArguments(profile);
}

/**
 * The failure ledger's file, beside the wake ledger the run was given.
 * @param ledgerPath the wake ledger's file
 */
function ledgerFile(ledgerPath: string): string {
  return join(dirname(ledgerPath), FAILURE_LEDGER_FILE);
}

/**
 * The failure ledger's recorder and the clock and sleep of the real run.
 * @param ledger the failure ledger's file
 */
function recordAndClockDependencies(ledger: string) {
  return {
    record: (events: FailureEvent[]) => recordFailures({ logPath: ledger, events, now: Date.now() }),
    now: Date.now,
    sleep: (ms: number) => { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); },
  };
}
