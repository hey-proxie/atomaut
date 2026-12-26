/** What `break-check` was asked. PURE. */
import { parseArgs } from "node:util";
import { parseSize } from "../ticket-mode/jobserver/budget-arguments.ts";
import { BYTES_PER_GB } from "../ticket-mode/jobserver/budget.ts";
import type { Options } from "./index.types.ts";

const DEFAULT_MINUTES = 5;
const DEFAULT_MEMORY_BYTES = 4 * BYTES_PER_GB;
const TEXT = { type: "string" } as const;

/** The options of `argv`, or why they are none. */
export function optionsOf(argv: readonly string[]): Options | string {
  try {
    const { values } = parseArgs({ args: [...argv], options: { base: TEXT, selector: TEXT, minutes: TEXT, memory: TEXT } });
    return checked(values);
  } catch (error) {
    return (error as Error).message;
  }
}

function checked({ base, selector, minutes, memory }: Partial<Record<"base" | "selector" | "minutes" | "memory", string>>): Options | string {
  const asked = Number(minutes ?? DEFAULT_MINUTES);
  if (!(asked > 0)) return "--minutes must be a number above 0";
  const memoryBytes = memory === undefined ? DEFAULT_MEMORY_BYTES : parseSize(memory);
  if (memoryBytes === null || memoryBytes <= 0) return "--memory must be a size, such as 4G or 512M";
  return { base: base ?? "origin/main", selector: selector ?? null, minutes: asked, memoryBytes };
}
