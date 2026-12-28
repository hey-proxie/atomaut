/**
 * The copies of the further jobs of a break check (HEY-533), each made when it is first needed, one at a time, and used again by a later job. The checkout may have changed since the start, so a new copy's tree must
 * be that of the first one, taken before any run.
 */
import { rm } from "node:fs/promises";
import { resolve } from "node:path";

import { makeCopy, treeOfCopy } from "./copies.ts";
import type { FurtherSetup } from "./further-copies.types.ts";

export class FurtherCopies {
  readonly #setup: FurtherSetup;
  #making: Promise<boolean> = Promise.resolve(true);
  #isChanged = false;

  constructor(setup: FurtherSetup) {
    this.#setup = setup;
  }

  /** Make ready the copy of job `job`; false when none is wanted by the time it would be made, or the checkout changed, so no further copy can be made. */
  prepare(job: number): Promise<boolean> {
    if (this.#setup.copies[job] !== undefined) return Promise.resolve(true);
    this.#making = this.#after(this.#making, job);
    return this.#making;
  }

  async #after(before: Promise<boolean>, job: number): Promise<boolean> {
    await before;
    return !this.#isChanged && this.#setup.isWanted() && this.#make(job);
  }

  async #make(job: number): Promise<boolean> {
    const { plan, directory, tree, copies } = this.#setup;
    const copy = resolve(directory, `copy-${job}`);
    await makeCopy(plan.root, copy, plan);
    if ((await treeOfCopy(copy)) !== tree) return this.#refuse(copy);
    this.#setup.isolations[job] = await this.#setup.isolationOf(job);
    copies[job] = copy;
    return true;
  }

  async #refuse(copy: string): Promise<boolean> {
    await rm(copy, { recursive: true, force: true });
    this.#isChanged = true;
    this.#setup.say("break-check: the checkout changed since the check started, so no further copy is made");
    this.#setup.onRefused();
    return false;
  }
}
