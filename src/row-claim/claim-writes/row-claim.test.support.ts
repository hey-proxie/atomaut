/** The fixtures the tests of `row-claim.test.ts` share with the tests moved out of it. */

import { mkdtempSync,rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { resolve } from "node:path";

import { memoryClaimGit } from "../claim-git-memory.test.support.ts";

export const memory = memoryClaimGit();

export const git = memory.git;

export function withTwoCheckouts(run: (fx: ReturnType<typeof twoCheckouts>) => void): void {
  const fx = twoCheckouts();
  try {
    run(fx);
  } finally {
    rmSync(fx.dir, { recursive: true, force: true });
  }
}

/**
 * Two repositories, each with its own bare origin holding `main`: the keyed one (`agent-org`) and the first tracker's checkout the process runs in.
 * The first tracker's origin holds a branch ending `-575` of another repository's row, which the row-branch rule must not read as this row's.
 */
export function twoCheckouts() {
  const directory = mkdtempSync(resolve(tmpdir(), "row-claim-clone-"));
  const make = (name: string, extraBranch?: string) => {
    const checkout = resolve(directory, name);
    memory.clone(checkout, { "f.txt": `${name}\n` });
    if (extraBranch) git(checkout, "push", "--quiet", "origin", `main:refs/heads/${extraBranch}`);
    return checkout;
  };
  return { dir: directory, keyed: make("agent-org"), primary: make("a11y-witness", "agent/someone-elses-575") };
}
