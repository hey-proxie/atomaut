/** A tracker that gives each ticket a plan naming its paths. */

import { writeFileSync } from "node:fs";
import { join } from "node:path";

import type { TicketSource } from "../../../../plugins/contracts/tracker.types.ts";
import { source } from "../run-setup-fixture/default-tracker.test.support.ts";
import type { KeyStep } from "./plan-files.test.support.types.ts";

export function planFiles(paths: Record<string, string[]>, refuse: KeyStep = () => {}): TicketSource {
  return { ...source, download: async (ticket, directory) => {
    refuse(ticket.key);
    const file = join(directory, `${ticket.key}-plan-x.md`);
    writeFileSync(file, `## Paths\n${(paths[ticket.key] ?? []).map((path) => `- \`${path}\``).join("\n")}\n`);
    return [file];
  } };
}
