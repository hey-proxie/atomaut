/** One cause module as the coupling check reads it: its absolute path and its text. */
export type CauseModuleText = { file: string; source: string };

/** One module specifier found in a cause module, with the path of the module it is found in. */
export type CauseModuleImport = { file: string; spec: string };
