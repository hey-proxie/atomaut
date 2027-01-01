/**
 * `tickets.improvements` as an attempt reads it (HEY-642): from the host file itself, each time, so turning it off stops the next stage. The board ignores a key it does not know (ADR 0004),
 * but an attempt spends money, so here such a key is refused by name.
 */
import { existsSync, readFileSync } from "node:fs";

import { jsonOf } from "../../ticket-eval/fields.ts";
import { improvementsOf } from "../settings/feature-readers.ts";
import type { ImprovementSettings } from "../settings/index.types.ts";
import { ticketsBlock } from "../settings/value-readers.ts";

/** The setting in the host file at `path`, nothing when there is no file or no block. THROWS on a file or a block that cannot be read. */
export function improvementSettingsIn(path: string): ImprovementSettings | undefined {
  if (!existsSync(path)) return undefined;
  const host = jsonOf(readFileSync(path, "utf8"), path);
  return improvementsOf(ticketsBlock(host).improvements);
}
