/** The step that lets the workers call Linear's reads. */

import type { OnboardStep, StepResult } from "../../../src/plugins/manifest/module.types.ts";
import { CONNECTORS } from "../connectors.ts";
import { keySource } from "../key.ts";
import { isReadable } from "./key-readable.ts";

/**
 * `connectors` with Linear's read and comment tools added where absent. A value that is not a list is left for the host reader to refuse (undefined: no change).
 * @param connectors the tracker block's connectors as they are, or undefined when there are none
 */
export function withConnectors(connectors: unknown): unknown {
  if (connectors === undefined) return [...CONNECTORS];
  if (!Array.isArray(connectors)) return connectors;
  return [...connectors, ...CONNECTORS.filter((pattern) => !connectors.includes(pattern))];
}

/** The step that lets the workers call Linear's reads: the tracker block's `connectors`, with the read and comment tools added where absent. */
export const readConnectors: OnboardStep = {
  name: "read connectors",
  explain: "Adds Linear's read and comment tools to the tracker block's connectors, which is what lets a worker read a ticket. Never a save of an issue, a state or a relation.",
  async run(settings, dependencies): Promise<StepResult> {
    if (!isReadable(keySource(settings.key), dependencies)) return { ok: false, detail: "" };
    return { ok: true, detail: "", settings: { connectors: withConnectors(settings.connectors) } };
  },
};
