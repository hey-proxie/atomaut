/** What became of a menu: the board pressed and is waiting for it, or a person has to answer it. */
export type MenuAnswer = "pressed" | "lane";

/** A run whose menu is answered: its key among the presses under way, its name in the log, when the board last pressed for it, and the press. */
export type MenuRun = Readonly<{ key: string; who: string; lastPress: () => number | undefined; press: () => Promise<unknown> }>;

/** The pane of a run for the menu: its text, or null when it could not be read, and the run's herdr name. */
export type MenuPane = Readonly<{ screen: string | null; name: string }>;
