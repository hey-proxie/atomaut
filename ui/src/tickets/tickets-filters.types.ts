/** One case of the filter menus: the menu, its items, the choice that picks, and what the button and the storage read after it. */
export type MenuCase = Readonly<{ menu: string; type: "checkbox" | "radio"; items: readonly string[]; pick: RegExp; clear: string; shown: readonly string[]; chosenButton: RegExp; storedKey: string; stored: readonly string[] }>;

/** Stops the page from being watched: what a test calls to leave the page. */
export type Leave = () => void;
