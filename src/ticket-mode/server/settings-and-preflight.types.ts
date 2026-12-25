/** The preview of a Settings edit: the base it was made against, and each change's old and new value. */
export type SettingsPreview = { base: string; changes: { old: string; new: string }[] };
