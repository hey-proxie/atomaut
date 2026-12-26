import type { BeforeTick } from "./index.types.ts";

/** The options of `toolForm`: the tool's directory, the project's checkout and settings, its ticks, its repository, and the atomaut home. */
export type ToolFormOptions = { tool: string; checkout: string; settings?: string; beforeTicks: BeforeTick[]; repo?: string | null; agentHome?: string; };

/** The inputs of `otherToolForm`: the tool's directory, the project's checkout and settings, and the atomaut home. */
export type OtherToolFormInput = { tool: string; checkout: string; settings: string; agentHome: string };

/** The inputs of `addedDeclarations`: the project's checkout, and the repository the unit asks `gh` about, if any. */
export type AddedDeclarationsInput = { checkout: string; repo: string | null };

/** One edit of the work tick's installed form: the line or text it finds, and what replaces it. */
export type WorkTickEdit = [anchor: RegExp, line: string];
