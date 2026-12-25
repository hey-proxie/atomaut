/** One button of a keyboard: the words it shows and the callback data it carries. */
export type ActionButton = { label: string; data: string; };

/** An option the brief offers, by its id and its label. */
export type KeyboardOption = { id: string; label: string; };

/** The options of a walk step's keyboard: whether the read did not show the step. */
export type WalkActionOptions = { retry?: boolean; };
