import type { CodeHost } from "../../contracts/code-host.types.ts";
import type { FakeStackSettles } from "./code-host-stack-settles.types.ts";

/**
 * The read of a repository's stacked settles over what a test seeded in `state`, each read recorded in `calls` as `readStackSettles <repository>`: the settles at or after `since`, as the contract says. The fake has no operation that writes,
 * so a test that holds `calls` can say the watch only read.
 *
 * @param state what the test seeded and the reads asked
 * @param calls the calls the fake records
 */
export function stackSettlesOf(state: FakeStackSettles, calls: string[]): Required<Pick<CodeHost, "readStackSettles">> {
  return {
    async readStackSettles(repository, since) {
      calls.push(`readStackSettles ${repository}`);
      state.asked.push({ repository, since });
      if (state.refusal !== null) throw new Error(state.refusal);
      return state.settles.get(repository)?.filter((settle) => settle.at >= since) ?? null;
    },
  };
}
