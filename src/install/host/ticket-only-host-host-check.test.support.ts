/** Test support for the host check on a ticket-only host (HEY-150): the host files it runs on and what a run that touches nothing looks like. */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after } from "node:test";

export const WHY = "this is a ticket-only host";
export const TICKET_ONLY = { schema: 1, clones: {}, tickets: { port: 4899 } };

export type Run = { status: number | null; stdout: string; stderr: string; home: string };

const scratch = mkdtempSync(join(tmpdir(), "ticket-only-host-check-"));
after(() => rmSync(scratch, { recursive: true, force: true }));

let written = 0;
/** A host file holding `host`. */
export function hostFile(host: object): string {
  const path = join(freshDirectory(), "host.json");
  writeFileSync(path, JSON.stringify(host));
  return path;
}

export function freshDirectory(): string {
  const dir = join(scratch, `d-${written++}`);
  mkdirSync(dir);
  return dir;
}

export const isEmpty = (dir: string): boolean => readdirSync(dir, { recursive: true }).length === 0;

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
