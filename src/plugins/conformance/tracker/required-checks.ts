// @ts-check
/** The checks every tracker must pass: `assigned`, `read` and `download`. */

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { expect, isString } from "../suite.ts";
import type { ScratchUse, SubjectCheck } from "./required-checks.types.ts";
import { expectTicket } from "./ticket-shape.ts";

export const ALWAYS: Readonly<Record<string, SubjectCheck>> = {
  "assigned lists tickets": async ({ source }) => {
    const tickets = await source.assigned();
    expect(Array.isArray(tickets), "assigned() must resolve a list");
    for (const [index, ticket] of tickets.entries()) expectTicket(ticket, `assigned()[${index}]`);
  },
  "read answers a ticket by its key": async ({ source, probe }) => {
    const ticket = await source.read(probe.known);
    expectTicket(ticket, `read(${probe.known})`);
    expect(ticket.key === probe.known, `read(${probe.known}) answered the ticket ${ticket.key}`);
  },
  "read answers null for a key the tracker has none of": async ({ source, probe }) => {
    expect((await source.read(probe.missing)) === null, `read(${probe.missing}) must resolve null for a key with no ticket, not a guess`);
  },
  "download returns the paths it fetched": async ({ source, probe }) => {
    const ticket = await source.read(probe.known);
    expectTicket(ticket, `read(${probe.known})`);
    await withScratch(async (directory) => {
      const paths = await source.download(ticket, directory);
      expect(Array.isArray(paths) && paths.every(isString), "download() must resolve a list of paths");
    });
  },
};

/** Runs `use` with a scratch directory, and removes it: `download` writes into one. */
async function withScratch(use: ScratchUse): Promise<void> {
  const directory = mkdtempSync(join(tmpdir(), "tracker-conformance-"));
  try {
    await use(directory);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}
