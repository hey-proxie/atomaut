/**
 * Test support: the git reads of `behind.ts` that the alert's reading makes, answered from checkouts held as plain data. `checkout-git.e2e.test.ts` runs one list of cases against this and git.
 */
import type { Git } from "../worktree-ready/worktree.ts";

/** A checkout as the reading sees it: the commit times (s) of what `HEAD` lacks of `origin/main`, oldest first, the branch it is on (`null` when detached), and whether it has the origin ref. */
export type MemoryCheckout = { lacks: number[]; branch: string | null; fetched: boolean };

const ORIGIN_REF = "origin/main";

/**
 * The stand-in over `checkouts`, by folder. A folder it does not know is no git checkout.
 * @param checkouts the checkouts it knows; a test changes one in place to move it
 */
export function memoryCheckoutGit(checkouts: Readonly<Record<string, MemoryCheckout>>): Git {
  return async (folder, args) => {
    const checkout = checkouts[folder];
    if (checkout === undefined) throw new Error(`fatal: not a git repository: ${folder}`);
    return answer(checkout, args);
  };
}

function answer(checkout: MemoryCheckout, args: readonly string[]): string {
  const [command] = args;
  const last = args[args.length - 1]!;
  if (command === "symbolic-ref") return symbolicRef(checkout, last);
  if (command === "rev-parse") return verified(checkout, last);
  if (command === "log" && last === `HEAD..${ORIGIN_REF}`) return lines(args.includes("--reverse") ? checkout.lacks : checkout.lacks.toReversed());
  if (command === "rev-list" && last === `HEAD..${ORIGIN_REF}`) return `${checkout.lacks.length}\n`;
  throw new Error(`the stand-in git does not answer ${args.join(" ")}`);
}

function symbolicRef({ branch, fetched }: MemoryCheckout, name: string): string {
  if (name === "HEAD" && branch !== null) return `refs/heads/${branch}\n`;
  if (name === "refs/remotes/origin/HEAD" && fetched) return `${ORIGIN_REF}\n`;
  throw new Error(`ref ${name} is not a symbolic ref`);
}

function verified({ fetched }: MemoryCheckout, name: string): string {
  if (fetched && name === `${ORIGIN_REF}^{commit}`) return `${"a".repeat(40)}\n`;
  throw new Error(`fatal: needed a single revision: ${name}`);
}

const lines = (values: readonly number[]): string => values.map((value) => `${value}\n`).join("");
