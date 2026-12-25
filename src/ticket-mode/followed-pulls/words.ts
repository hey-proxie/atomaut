// @ts-check
/** What the board and `follow_pr` say of one followed pull request. It loads no part of the pool, since the MCP server reads it too. PURE. */
import { pullLabel } from "../board-view/pull-label.ts";

import type { FollowedLine } from "./words.types.ts";

/**
 * One followed pull request in one line. PURE.
 * @param line the pull request as the board lists it
 */
export const followedWords = (line: FollowedLine): string => `${pullLabel(line.url)}${line.head === null ? "" : ` at ${line.head.slice(0, 7)}`}: ${line.state}`;
