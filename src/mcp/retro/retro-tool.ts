// @ts-check
/**
 * `atomaut mcp`'s `retro` (HEY-440): where the time went and what keeps coming back, through the board's `GET /api/retro`. A run's own way to the same answer is `atomaut retro`.
 * @module
 */
import type { RetroAnswer } from "../../ticket-mode/retro-figures/figures.types.ts";
import { retroText } from "../../ticket-mode/retro-figures/text.ts";
import { scorecardLines } from "../../ticket-mode/scorecard/text.ts";
import type { BoardClient } from "../board/board-client.types.ts";
import { CONCISE_BYTES, detailText, fitLines } from "../cap.ts";
import type { Tool, ToolAnswer } from "../protocol.types.ts";
import { readTool } from "../read-tools/read-tool.ts";
import type { ReadDependencies } from "../read-tools/read-tool.types.ts";
import { DETAIL_SCHEMA, isDetailWanted, objectSchema, timeArgument, timeSchema } from "../tool-arguments.ts";
import type { Arguments } from "../tool-arguments.types.ts";
import type { RetroAsk } from "./retro-tool.types.ts";

/** The most bytes of the words: the answer is several lists, so more than one list takes. */
const RETRO_BYTES = 4 * CONCISE_BYTES;

/** What a `detail` answer over its cap gives up first, so the scorecard does not cost the whole answer (HEY-636). */
const BY_REPOSITORY = { path: ["scorecard", "repositories"], drop: "back", get: () => "atomaut retro --json" } as const;

export function retroTools(dependencies: ReadDependencies): Tool[] {
  return [
    readTool(dependencies, { name: "retro", title: "Retro", inputSchema: objectSchema({ since: timeSchema("the start of the period; 7d when not given, at most 17 days back"),
      until: timeSchema("the end of the period, not part of it; now when not given"), detail: DETAIL_SCHEMA }),
    description: "Where the time went (median and 9 in 10 per repository), what sent work back, what left the merge queue, what the board warned of, which files made runs wait and the scorecard of autonomy and quality (successful tickets, cost, first-pass approval and more), each with the change against the period before and the runs behind it. "
      + "Files nothing. detail: true answers JSON with every run." }, retro),
  ];
}

async function retro(dependencies: ReadDependencies, toolArguments: Arguments): Promise<ToolAnswer> {
  const now = dependencies.now();
  const answer = await askRetro(dependencies.board, { since: timeArgument(toolArguments, "since", now), until: timeArgument(toolArguments, "until", now) });
  if (isDetailWanted(toolArguments)) return { text: detailText(answer, [BY_REPOSITORY]) };
  const { scorecard, ...rest } = answer;
  return { text: [retroText(rest), scorecardLines(scorecard).join("\n")].filter((part) => part !== "").map(fitted).join("\n") };
}

/** `words` cut to what one part of the answer may take: the scorecard has its own room, so it takes none from the rest (HEY-636). */
function fitted(words: string): string {
  const [head = "", ...lines] = words.split("\n");
  return fitLines(head, lines, { limit: RETRO_BYTES });
}

/** The retro from `since` to `until`, as `board` answers it. */
export async function askRetro(board: BoardClient, { since, until }: RetroAsk): Promise<RetroAnswer> {
  const query = new URLSearchParams({ ...(since !== undefined && { since: String(since) }), ...(until !== undefined && { until: String(until) }) });
  return (await board.read(`/api/retro?${query}`)) as RetroAnswer;
}
