import type { Row } from "../../../../src/ticket-mode/settings-view/settings-view.types.ts";

/** How a row is edited in place: its draft, what typing does, and whether the input is read-only. */
export type Edit = Readonly<{ draft: string | undefined; onType: (text: string) => void; readOnly: boolean }>;

/** The props of one host-file key: the row, its edit, and what is said of it. */
export type SettingRowProps = Readonly<{ row: Row; edit: Edit | null; staged: boolean; problem: string | undefined }>;

/** The props of a row's text: its key and words, and the problem with its draft, if any. */
export type SettingTextProps = Readonly<{ row: Row; problem: string | undefined }>;

/** The props of a row's control: the value or the input, and the reset button. */
export type SettingControlProps = Readonly<{ row: Row; edit: Edit | null }>;

/** The props of an editable row's input. */
export type RowInputProps = Readonly<{ row: Row; edit: Edit }>;

/** The props of a switch: the row, its edit, the text it shows, and the name of its input. */
export type SwitchInputProps = Readonly<{ row: Row; edit: Edit; text: string; name: Readonly<{ "aria-label": string }> }>;
