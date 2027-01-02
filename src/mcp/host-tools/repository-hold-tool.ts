// @ts-check
/**
 * `atomaut mcp`'s release_repo (HEY-109): clear the board's hold on a repository, so its queued runs may start again.
 *
 * THE BOARD HOLDS A REPOSITORY WHEN WORK IN IT CANNOT BE PUSHED (`ticket-mode/repo-holds/`): a run's push was refused twice, or the clone's origin names a repository GitHub has moved. A passing push check clears the first by itself;
 * this tool is the person's way to clear either by hand, as the card has no button for it. The board's route refuses a hold that would only be set again, a transfer while the clone's origin still names the moved repository, in its own
 * words, and the tool answers that refusal unchanged. A repository taken out of the host file's `clones` is released whatever its hold (HEY-705). It is the person's: one of the tools the ticket hook refuses to every run under any server name (`tool-names.ts`).
 */
import { actionTool, CHANGES } from "../action-tools/action-tool.ts";
import type { ActionDependencies } from "../action-tools/action-tool.types.ts";
import type { Tool, ToolAnswer } from "../protocol.types.ts";
import { CONFIRM_SCHEMA, confirmRefusal, objectSchema, textArgument } from "../tool-arguments.ts";
import type { Arguments } from "../tool-arguments.types.ts";

/** A clone key as the host file names it: the repository's name (`.github` is one), never a path. */
const CLONE_KEY = /^[A-Za-z0-9._-]+$/;

/** The one argument besides `confirm`: which repository, by the clone key `board_status` and a held card name it. */
const REPO_SCHEMA = { type: "string", description: "the held repository's clone key, as the held card or board_status names it, such as agent-org" } as const;

/**
 * The release_repo tool.
 *
 * @param dependencies the board it releases through
 */
export function repositoryHoldTools(dependencies: ActionDependencies): Tool[] {
  return [
    actionTool({ name: "release_repo", title: "Release a held repository", annotations: CHANGES, inputSchema: objectSchema({ repo: REPO_SCHEMA, confirm: CONFIRM_SCHEMA }, ["repo", "confirm"]),
      description: "Clear the board's hold on a repository, so its queued runs may start again. The board holds a repository when a run's push to it was refused twice, or when its clone's origin names a repository GitHub has moved; a queued run of a held "
        + "repository stays queued with the reason on its card. A passing push check clears a push hold by itself, and so does the holding ticket being Done or its pull request merging. The board refuses a repository with no hold, and a transfer hold while the clone's origin still names the moved repository: point the origin at "
        + "the new name first, or move the tickets to the board that owns it. A repository that is no longer in the host file's clones is released whatever its hold. Needs confirm: true." }, (arguments_) => releaseRepository(dependencies, arguments_)),
  ];
}

/**
 * `release_repo(repo, confirm)`: post the board's release of the repository's hold and say it is done; the board's refusal is the tool's answer, unchanged.
 *
 * @param dependencies the board
 * @param arguments_ the call's arguments
 */
async function releaseRepository(dependencies: ActionDependencies, arguments_: Arguments): Promise<ToolAnswer> {
  const repository = textArgument(arguments_, "repo");
  if (!CLONE_KEY.test(repository)) throw new Error("repo must be a clone key, such as agent-org");
  const unconfirmed = confirmRefusal(arguments_, `releasing ${repository}`);
  if (unconfirmed !== null) return unconfirmed;
  await dependencies.board.send(`/api/repo-holds/${encodeURIComponent(repository)}/release`, {});
  return { text: `released ${repository}: its queued runs may start again` };
}
