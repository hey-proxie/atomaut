// @ts-check
// module: the deps a test gives a plugin (A11-159) -- every seam answers nothing, so a test names only the ones it uses
//
// `fetch` refuses, `exec` is a program that cannot start, `probe` finds nothing answering, and every file is unreadable, so a plugin that reaches past what its test injected fails loudly instead of touching the
// network, a program or the disk.
import type { ExecResult, MessagingHelpers, PluginDeps, PublishingHelpers, ReviewerHelpers } from "../manifest.ts";
import { corePolicy } from "../policy.ts";
import { coreRowsHelpers } from "../code-host-slot.ts";
import "../rows.ts"; // registers the part of row mode that reads nothing of the project, so a test needs no project to build a code host; the part that reads it is `row-mode.ts`'s

const NO_PROGRAM: ExecResult = { status: null, stdout: "", stderr: "no program is injected" };

const GATE_NOT_INJECTED = "the reviewer gate is not injected: a test that needs it gives `reviewing: gateHelpers()` (src/plugins/reviewing-gate.ts)";

/**
 * The reviewer's helpers a test is given: none of the gate. The gate's modules are most of the core, so a fake that handed them would put every plugin's test in the closure of
 * all of it (HEY-154). `loadGate` resolves and `gateRefusal` says why there is no gate; `gate` and `board` refuse by name, as every other seam here does.
 */
const noGate = (): ReviewerHelpers => ({
  loadGate: () => Promise.resolve(),
  gateRefusal: () => GATE_NOT_INJECTED,
  gate: () => { throw new Error(GATE_NOT_INJECTED); },
  board: () => { throw new Error("the reviewer's board collaborators are not injected: a test that needs them gives `reviewing` itself"); },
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

/** The messaging helpers a test is given: plain functions that refuse, so a plugin that destructures them in `create` still builds. Their module reaches the messaging files, which most plugins' tests have no use for (HEY-237). */
const noMessaging = (): MessagingHelpers => ({
  redactingFetch: notInjected("messaging", "redactingFetch", "messagingHelpers()"), readSecretFile: notInjected("messaging", "readSecretFile", "messagingHelpers()"), secretFileProblem: notInjected("messaging", "secretFileProblem", "messagingHelpers()"),
  readChairman: notInjected("messaging", "readChairman", "messagingHelpers()"), readAnnouncementsChatId: notInjected("messaging", "readAnnouncementsChatId", "messagingHelpers()"),
});

/** The publishing helpers a test is given: plain functions that refuse. Their module reaches the publish protocol, which most plugins' tests have no use for (HEY-237). */
const noPublishing = (): PublishingHelpers => ({
  briefText: notInjected("publishing", "briefText", "publishingHelpers()"), result: notInjected("publishing", "result", "publishingHelpers()"),
});

/** Plugin deps for a test: `over` replaces any seam. */
export function fakePluginDeps(over: Partial<PluginDeps> = {}): PluginDeps {
  return {
    env: {}, stateDir: "/state", log: () => undefined, pick: "assigned", clones: {}, policy: corePolicy(),
    fetch: () => Promise.reject(new Error("fetch is not injected")),
    exec: () => NO_PROGRAM,
    execAsync: () => Promise.resolve(NO_PROGRAM),
    readFile: (path) => { throw new Error(`ENOENT: ${path}`); },
    mode: () => null,
    probe: () => Promise.resolve(null),
    messaging: noMessaging(), publishing: noPublishing(), reviewing: noGate(), rows: coreRowsHelpers,
    place: () => Promise.resolve({ kind: "no-project" }),
    ...over,
  };
}
