/** The options of `toolForm`: the tool's directory, the project's checkout and settings, its repository, and the atomaut home. */
export type ToolFormOptions = { tool: string; checkout: string; settings?: string; repo?: string; agentHome?: string; };

/** The inputs of `otherToolForm`: the tool's directory, the project's checkout and settings, and the atomaut home. */
export type OtherToolFormInput = { tool: string; checkout: string; settings: string; agentHome: string };

/** The inputs of `addedDeclarations`: the project's checkout, and the repository the unit asks `gh` about, if any. */
export type AddedDeclarationsInput = { checkout: string; repo?: string };
