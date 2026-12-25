import type { Size } from "../../../src/ticket-mode/ui-server/capture.types.ts";

/** A screen of the checks with the frame it is captured in, and the label the capture is named by. */
export type FramedScreen = Readonly<{ name: string; size: Size }>;
