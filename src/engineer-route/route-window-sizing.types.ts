/** A window the Region gives: its size in tokens, and what it was read from. */
export type WindowSize = { tokens: number; basis: string };

/** The window a route starts with: its size, what it was read from, and whether the provider's answers were read to set it. */
export type Sizing = WindowSize & { /** The provider's answers were read, so the line says what they did even when they moved nothing. */ provider: boolean };
