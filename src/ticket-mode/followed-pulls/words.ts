// @ts-check
/** What the board and `follow_pr` say of one followed pull request. It loads no part of the pool, since the MCP server reads it too. PURE. */
import { pullLabel } from "../board-view/pull-label.ts";

/** One followed pull request as `follow_pr` lists it: its address, since when (ms), its head (null before the first look), and how it stands. */
export type FollowedLine = Readonly<{ url: string; since: number; head: string | null; state: string }>;

/**
 * One followed pull request in one line. PURE.
 * @param line the pull request as the board lists it
 */
export const followedWords = (line: FollowedLine): string => `${pullLabel(line.url)}${line.head === null ? "" : ` at ${line.head.slice(0, 7)}`}: ${line.state}`;
