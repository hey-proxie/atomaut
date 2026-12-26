/** What a host serves (HEY-296): an org of standing sessions, or tickets only. */
export type HostMode = "org" | "tickets";

/** The `mode` a host declares, or nothing when it declares none. */
export type ModeReading = { mode?: HostMode };

/** A tool's path and the file its value came from. */
export type ToolAndSource = { tool: string; source: string };
