import type { AsyncGh, FailedCall } from "../index.types.ts";
import { pullOf } from "./pull-feedback/pull-address.ts";
import type { DraftView } from "./set-draft.types.ts";

/**
 * Makes the pull request at `url` a draft, and answers whether it is now one (contract 5.17). THROWS, in GitHub's own first line, for an address that is no pull request and for a call GitHub refuses. Asking it of a draft is done.
 * @param url the address of the pull request
 * @param gh the async `gh` runner the calls go through
 */
export const isNowDraftAsync = (url: string, gh: AsyncGh): Promise<boolean> => changed(namedPull(url), ["--undo"], gh);

/**
 * Marks the pull request at `url` ready for review, and answers whether it now is. It throws and is repeatable as {@link isNowDraftAsync} is.
 * @param url the address of the pull request
 * @param gh the async `gh` runner the calls go through
 */
export const isNowUndraftedAsync = (url: string, gh: AsyncGh): Promise<boolean> => changed(namedPull(url), [], gh);

/** The call on the pull request `named` with `flags`, read back through `gh`: true when it is as the call asked, a draft with a flag and ready without one. */
async function changed(named: string[], flags: readonly string[], gh: AsyncGh): Promise<boolean> {
  try {
    return await asked(named, flags, gh);
  } catch (error) {
    throw new Error(firstLine(error), { cause: error });
  }
}

/** The call {@link changed} makes over `named`, `flags` and `gh`, then the read back. */
async function asked(named: string[], flags: readonly string[], gh: AsyncGh): Promise<boolean> {
  await gh(["pr", "ready", ...named, ...flags]);
  const { isDraft } = JSON.parse(await gh(["pr", "view", ...named, "--json", "isDraft"])) as DraftView;
  const isDraftWanted = flags.length > 0;
  return isDraft === isDraftWanted;
}

/** The arguments that name the pull request at `url`. THROWS for an address that is no pull request. */
function namedPull(url: string): string[] {
  const pull = pullOf(url);
  if (pull === null) throw new Error(`${url} is not a GitHub pull request address`);
  return [String(pull.number), "--repo", `${pull.owner}/${pull.repo}`];
}

/** The first line `gh` printed about `error` that says something. */
function firstLine(error: unknown): string {
  const { stderr } = error as FailedCall;
  const text = typeof stderr === "string" && stderr.trim() !== "" ? stderr : String((error as Error)?.message ?? error);
  return text.split("\n").map((line) => line.trim()).find((line) => line !== "" && !line.startsWith("Command failed:")) ?? "GitHub refused to change the draft state";
}
