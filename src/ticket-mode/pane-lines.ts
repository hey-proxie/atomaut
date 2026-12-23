// @ts-check
/**
 * This file imports nothing: the MCP server imports it and must start without a project, so it cannot import `pane-route.ts`, which reads the project's leak patterns.
 */

/** The lines a read answers when none are asked for. */
export const DEFAULT_PANE_LINES = 40;
/** The most lines one read may ask for: 200 lines stay well within the 200 KB detail cap. */
export const MAX_PANE_LINES = 200;
