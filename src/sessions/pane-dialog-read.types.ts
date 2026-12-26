/** What the reader takes from a pane: the question and the choices. */
export type Dialog = { question: string; choices: string[] };
/** One line of a pane as read: its indent, its column, whether it is marked, its option number and its text. */
export type Line = { indent: number; col: number; marker: boolean; number: number | null; text: string };
/** A dialog with the lines it was read from: the question's paragraph as the pane draws it, every line above that paragraph, trimmed, and which choice the selector is on, null when the pane marks none. */
export type DialogLines = { dialog: Dialog; paragraph: string[]; above: string[]; selected: number | null; numbered: boolean };
/** Where a menu's tail ends, and whether it carries a key hint. */
export type MenuTail = { end: number; hinted: boolean; };
/** The line numbers of one option run, and whether it is a selector run. */
export type OptionRun = { run: number[]; selector: boolean; };
/** The pane's raw and parsed lines, with an option run and where the menu ends. */
export type OptionRunContext = { raw: string[]; lines: (Line | null)[]; run: number[]; end: number; };
/** The paragraph that asks the question, and the line it is found at. */
export type QuestionParagraph = { paragraph: string[]; aboveAt: number; };

/** The gap between two lines of a run, and the line the gap must continue. */
export type GapSeams = { lines: (Line | null)[]; from: number; to: number; line: Line; };
