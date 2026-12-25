import type { CodeHost, StackSettle } from "../contracts/code-host.types.ts";

/**
 * What the fake holds of the stacked pull requests each repository settled (contract 4.11, HEY-23), and what a test sets: the settles by `owner/name`. A repository the fake was given none for cannot be asked about, and is null. `asked` lists
 * each read, with the time it was asked from, in order. `refusal` is why a read throws, or null.
 */
export type FakeStackSettles = { settles: Map<string, readonly StackSettle[]>; asked: { repository: string; since: number }[]; refusal: string | null };

/**
 * The read of a repository's stacked settles over what a test seeded in `state`, each read recorded in `calls` as `readStackSettles <repository>`: the settles at or after `since`, as the contract says. The fake has no operation that writes,
 * so a test that holds `calls` can say the watch only read.
 *
 * @param state what the test seeded and the reads asked
 * @param calls the calls the fake records
 */
export function stackSettlesOf(state: FakeStackSettles, calls: string[]): Pick<CodeHost, "readStackSettles"> {
  return {
    async readStackSettles(repository, since) {
      calls.push(`readStackSettles ${repository}`);
      state.asked.push({ repository, since });
      if (state.refusal !== null) throw new Error(state.refusal);
      return state.settles.get(repository)?.filter((settle) => settle.at >= since) ?? null;
    },
  };
}
