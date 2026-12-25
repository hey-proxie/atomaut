/**
 * A TRACKER'S MCP SERVER MAY RENAME ITS TOOLS (HEY-285). On 2026-12-22 Linear's did (`save_issue` became `CreateIssue`), and every new-ticket run failed: the board grants and
 * refuses tools by name. A tracker's manifest (`agentOrg.tooling.renamedTools`) says which old name each new one stands for, and the hook judges a call under the old name, so
 * every rule and every host's connector pattern applies as before. A name the table does not list is judged under its own name. Pure data: the hook reads it from the manifests.
 */

/** A new tool name's entry: the name it stands for, and the inputs it is limited to, each a dotted path with the values it may hold. */
export type RenamedTool = Readonly<{ as: string; only?: Readonly<Record<string, readonly string[]>> }>;

/** The renamed tools, by new name. */
export type RenamedTools = Readonly<Record<string, RenamedTool>>;


/** A tool name the judge settled on. */
export type ToolNamed = { name: string };

/** A tool name the judge refused, with the reason. */
export type ToolRefused = { refusal: string };

/** What judging a tool name answers: the name to use, or the refusal. */
export type JudgedName = Readonly<ToolNamed | ToolRefused>;
