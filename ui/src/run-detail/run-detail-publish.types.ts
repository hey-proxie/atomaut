import type { detailOf } from "../../test/publish/publish-stand.ts";
/** The board a Publish test draws the run as: the boards of the run page, as the stand draws them. */
export type Board = Parameters<typeof detailOf>[0];
