/** The options of a page's rendering: the time the page says it was made. */
export type RenderOptions = { generatedAt: number };

/** A label function for the values of a tally. */
export type ValueLabel<Value> = (value: Value) => string;
