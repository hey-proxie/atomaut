/** What became of a menu: the board pressed and is waiting for it, or a person has to answer it. */
export type MenuAnswer = "pressed" | "lane";

/** The pane of a run for the menu: its text, or null when it could not be read, and the run's herdr name. */
export type MenuPane = Readonly<{ screen: string | null; name: string }>;
