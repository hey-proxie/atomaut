import type { RefObject } from "react";

import type { QueueView } from "../api/types.ts";
import type { useModalFocus } from "../lifecycle/use-modal-focus.ts";
import type { Page } from "../shell/routes.types.ts";
import type { ShellValue } from "../shell/ShellProvider.types.ts";
import type { Match } from "./search-model.types.ts";
import type { viewOf } from "./SearchPalette/palette-view.ts";
import type { useOpeners } from "./SearchPalette/use-openers.ts";
import type { useResults } from "./SearchPalette/use-results.ts";

/** A call the palette makes when a button is pressed or a row is closed. */
export type PaletteAction = () => void;

/** A call that makes a row the active one, by its index in the list. */
export type ChooseRow = (index: number) => void;

/** What every row needs of the palette: the words to highlight, the queue its status is read from, and what hovering, Open ticket and View run do. */
export type RowContext = Readonly<{ query: string; queue: QueueView | null; onActive: ChooseRow; onOpen: (match: Match) => void; onRun: (match: Match) => void }>;

/** The search's results, as the palette reads them. */
export type Results = ReturnType<typeof useResults>;

/** The palette's openers: what opening a row, viewing its run and remembering it do. */
export type Openers = ReturnType<typeof useOpeners>;

/** What the palette derives from its state for its rows, its keys and its count. */
type View = ReturnType<typeof viewOf>;

/** The focus trap's key handler. */
export type TrapKey = ReturnType<typeof useModalFocus>["onKeyDown"];

/** Everything the palette's parts read: the shell, the focus trap, the typed words, the results and the openers. */
export type PaletteState = Readonly<{
  shell: ShellValue; dialog: RefObject<HTMLDivElement | null>; trapKey: TrapKey; input: RefObject<HTMLInputElement | null>;
  text: string; setText: (text: string) => void; chosen: number; setChosen: ChooseRow; results: Results; openers: Openers; onClose: PaletteAction;
}>;

/** The props of the palette: the page it is open over, and the call that closes it. */
export type SearchPaletteProps = Readonly<{ page: Page; onClose: PaletteAction }>;

/** The props of a part that reads the palette's state. */
export type PaletteStateProps = Readonly<{ state: PaletteState }>;

/** The props of a part that reads the palette's state and what it derives from it. */
export type PaletteStateViewProps = Readonly<{ state: PaletteState; view: View }>;
