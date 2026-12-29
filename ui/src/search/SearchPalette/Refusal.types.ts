import type { PaletteAction } from "../SearchPalette.types.ts";

/** The props of a refusal: its bold title, what went wrong, and the Retry it offers, when it offers one. */
export type RefusalProps = Readonly<{ title: string; sentence: string; onRetry?: PaletteAction }>;
