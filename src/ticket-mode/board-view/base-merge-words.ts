// @ts-check
import type { BaseMergeStep } from "../queue/run-log.types.ts";
import { pullLabel } from "./pull-label.ts";

/**
 * What the board did about a pull request's base, in the card's words: "a11ign/agent-org #1921 conflicts with main: merging main in". PURE.
 * The run's Timeline and the server's log use these same words.
 * @param url the pull request's address
 * @param base the branch it merges into, or null when the host did not say
 * @param step what the board did: merging, behind, round, waiting, held or capped
 */
export function baseMergeWords(url: string, base: string | null, step: BaseMergeStep): string {
  const into = base ?? "its base";
  const pull = pullLabel(url);
  switch (step) {
    case "merging": { return `${pull} conflicts with ${into}: merging ${into} in`;
    }
    case "behind": { return `${pull} is behind ${into}: merging ${into} in`;
    }
    case "round": { return `${pull} conflicts with ${into}: conflict round started`;
    }
    case "waiting": { return `${pull} conflicts with ${into}: waits for the running worker`;
    }
    case "held": { return `${pull} conflicts with ${into}: the run waits on a person, so no round is started`;
    }
    case "capped": { return `${pull} conflicts with ${into}: the board's rounds are used up; Respond to review starts another`;
    }
  }
}

/** What the board's log says of a real conflict with `base`, the branch it merges into, on the pull request at `url`, which no ticket holds (HEY-31): there is no run to start a round for. PURE. */
export function unheldConflictWords(url: string, base = "its base"): string {
  return `${pullLabel(url)} conflicts with ${base}: no ticket holds it, so no round is started`;
}
