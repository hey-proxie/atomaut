/** Test support for the host check on a ticket-only host (HEY-150): the host files it runs on and what a run that touches nothing looks like. */
import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after } from "node:test";

import type { Run } from "./ticket-only-host-host-check.test.support.types.ts";

export const WHY = "this is a ticket-only host";
export const TICKET_ONLY = { schema: 1, clones: {}, tickets: { port: 4899 } };

const scratch = mkdtempSync(join(tmpdir(), "ticket-only-host-check-"));
after(() => rmSync(scratch, { recursive: true, force: true }));

/** A host file holding `host`. */
export function hostFile(host: object): string {
  const path = join(freshDirectory(), "host.json");
  writeFileSync(path, JSON.stringify(host));
  return path;
}

/** A new, empty folder under the scratch folder. */
export function freshDirectory(): string {
  return mkdtempSync(join(scratch, "d-"));
}

/** Whether the folder `directory` holds nothing, not even in its subfolders. */
export const isEmpty = (directory: string): boolean => readdirSync(directory, { recursive: true }).length === 0;

/**
 * A `run` that exits 0, whose stdout starts with `line`, and that wrote nothing under its HOME.
 * @param run the finished run, in a child or in this process
 * @param line what its stdout starts with
 * @param stderrMustNotMatch a pattern its stderr must not hold
 */
export function assertSaysAndTouchesNothing(run: Run, line: string, stderrMustNotMatch?: RegExp): void {
  assert.equal(run.status, 0, run.stderr);
  assert.ok(run.stdout.startsWith(line), run.stdout);
  if (stderrMustNotMatch) assert.doesNotMatch(run.stderr, stderrMustNotMatch);
  assert.ok(isEmpty(run.home), `wrote under HOME: ${readdirSync(run.home, { recursive: true }).join(", ")}`);
}
