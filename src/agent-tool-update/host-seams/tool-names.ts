/** The tool and smoke names the command answers for, and which tools the smoke start of each seat kind exercises. */
import { present } from "../../lib/present.ts";
import type { SmokeEntry, SmokeKind } from "../index.types.ts";

export const TOOLS = ["codex-cli", "codex-daemon", "claude-code"] as const;

/** Which tools each smoke exercises: a reviewer is Codex (the CLI starts it, the daemon serves it), a worker is Claude Code. */
export const SMOKES: readonly SmokeEntry[] = [
  { kind: "reviewer", product: "codex", tools: ["codex-cli", "codex-daemon"] },
  { kind: "worker", product: "claude", tools: ["claude-code"] },
];

/**
 * The product and the tools a smoke start of `kind` exercises. {@link SMOKES} has one entry for each kind.
 * @param kind the seat kind that is smoke-started
 */
export function smokeEntryOf(kind: SmokeKind): SmokeEntry {
  return present(SMOKES.find((entry) => entry.kind === kind), "the smoke entry of the seat kind");
}
