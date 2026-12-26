/** Says each name it has not said yet. */
export type SayUnknown = (names: readonly string[]) => void;

/** Where a line of what a command says goes: stderr, unless a test gives another writer. */
export type SettingLineWriter = (line: string) => void;

/** The version that ignores a setting, as the line names it, or null when it cannot be read. */
export type IgnoringVersionReader = () => string | null;
