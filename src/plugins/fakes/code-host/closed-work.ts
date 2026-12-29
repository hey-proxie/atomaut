// @ts-check
/**
 * The fake's read of what a pull request closed without merging still held.
 */

import type { CodeHost } from "../../contracts/code-host.types.ts";
import type { Pulls } from "../repository/code-host-fake-state.types.ts";

/**
 * The read of what a closed pull request still held (contract 1.20) over what a test seeded: null for a pull request that is open, merged or never given, as the contract says. An open or merged pull request is not read, since its work is not final, or it is on its base.
 * @param pulls every pull request the fake holds, by address
 * @param calls where each read is recorded
 */
export function closedWorkOf(pulls: Pulls, calls: string[]): Required<Pick<CodeHost, "readClosedWork">> {
  return {
    async readClosedWork(url) {
      calls.push(`readClosedWork ${url}`);
      const pull = pulls.get(url);
      if (pull?.state !== "closed") return null;
      const { branch = `branch-${pull.number}`, commits = [], files = [], filesComplete = true } = pull.closedWork ?? {};
      return { number: pull.number, url, base: pull.base, branch, head: pull.head, commits, files, filesComplete };
    },
  };
}
