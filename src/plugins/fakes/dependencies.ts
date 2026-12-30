// @ts-check
import "../rows.ts";

import { coreRowsHelpers } from "../activation/code-host-slot.ts";
import { corePolicy } from "../handed-to-plugins/policy.ts";
import type { ExecResult, PluginDependencies } from "../manifest/dependencies.types.ts";
import type { MessagingHelpers } from "../manifest/messaging.types.ts";
import type { PublishingHelpers } from "../manifest/publishing.types.ts";
import type { ReviewerHelpers } from "../manifest/reviewer.types.ts";

const NO_PROGRAM: ExecResult = { status: null, stdout: "", stderr: "no program is injected" };

const GATE_NOT_INJECTED = "the reviewer gate is not injected: a test that needs it gives `reviewing: gateHelpers()` (src/plugins/handed-to-plugins/reviewing-gate.ts)";

/**
 * The reviewer's helpers a test is given: none of the gate. The gate's modules are most of the core, so handing them out would put every plugin's test in the closure of all of it.
 */
const noGate = (): ReviewerHelpers => ({
  loadGate: () => Promise.resolve(),
  gateRefusal: () => GATE_NOT_INJECTED,
  gate: () => { throw new Error(GATE_NOT_INJECTED); },
  board: () => { throw new Error("the reviewer's board collaborators are not injected: a test that needs them gives `reviewing` itself"); },
  codex: { read: async () => ({ kind: "missing" }), spentWindows: () => [], said: async () => ({ line: GATE_NOT_INJECTED, state: "unknown" }) },
});

/**
 * A helper the fake does not hand: it throws, saying what a test injects to have it.
 *
 * @param group the kind of helper, `messaging` or `publishing`
 * @param name the helper's own name
 * @param inject the expression a test gives for the group to have the real helpers
 */
const notInjected = (group: "messaging" | "publishing", name: string, inject: string) => (): never => {
  throw new Error(`the ${group} helper ${name} is not injected: a test that needs it gives \`${group}: ${inject}\``);
};

/** The messaging helpers a test is given: plain functions that refuse, so a plugin that destructures them in `create` still builds. Their module reaches the messaging files, which most plugins' tests have no use for. */
const noMessaging = (): MessagingHelpers => ({
  redactingFetch: notInjected("messaging", "redactingFetch", "messagingHelpers()"), readSecretFile: notInjected("messaging", "readSecretFile", "messagingHelpers()"), secretFileProblem: notInjected("messaging", "secretFileProblem", "messagingHelpers()"),
  readChairman: notInjected("messaging", "readChairman", "messagingHelpers()"), readAnnouncementsChatId: notInjected("messaging", "readAnnouncementsChatId", "messagingHelpers()"),
});

/** The publishing helpers a test is given: plain functions that refuse. Their module reaches the publish protocol, which most plugins' tests have no use for. */
const noPublishing = (): PublishingHelpers => ({
  briefText: notInjected("publishing", "briefText", "publishingHelpers()"), result: notInjected("publishing", "result", "publishingHelpers()"),
});

const unansweredSeams = (): Pick<PluginDependencies, "fetch" | "exec" | "execAsync" | "readFile" | "mode" | "probe" | "place"> => ({
  fetch: () => Promise.reject(new Error("fetch is not injected")),
  exec: () => NO_PROGRAM,
  execAsync: () => Promise.resolve(NO_PROGRAM),
  readFile: (path) => { throw new Error(`ENOENT: ${path}`); },
  mode: () => null,
  probe: () => Promise.resolve(null),
  place: () => Promise.resolve({ kind: "no-project" }),
});

/**
 * Plugin deps for a test: `over` replaces any seam. Every other seam answers nothing, so a plugin that reaches past what its test injected fails loudly instead of touching the network, a program or the disk.
 * This file loads `../rows.ts`, which registers the part of row mode that reads nothing of the project, so a test needs no project to build a code host.
 *
 * @param over the seams a test replaces, each by its name
 */
export function fakePluginDependencies(over: Partial<PluginDependencies> = {}): PluginDependencies {
  return {
    env: {}, stateDir: "/state", log: () => undefined, pick: "assigned", clones: {}, policy: corePolicy(),
    ...unansweredSeams(),
    messaging: noMessaging(), publishing: noPublishing(), reviewing: noGate(), rows: coreRowsHelpers,
    ...over,
  };
}
