import type { PaletteAction } from "../SearchPalette.types.ts";

/** The props of the Close button: the call that closes the palette when it is pressed. */
export type CloseButtonProps = Readonly<{ onClose: PaletteAction }>;
