/** Closes what the caller shows, by hiding it. */
export type CloseShown = () => void;

/** Listens for a press outside the container, which closes what the caller shows. */
export type OutsidePressListener = (event: PointerEvent) => void;

/** Listens for the Escape key, which closes what the caller shows. */
export type EscapeListener = (event: KeyboardEvent) => void;
