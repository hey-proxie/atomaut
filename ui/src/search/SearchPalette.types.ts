import type { RefObject } from "react";

import type { QueueView } from "../api/types.ts";
import type { useModalFocus } from "../lifecycle/use-modal-focus.ts";
import type { Page } from "../shell/routes.types.ts";
import type { ShellValue } from "../shell/ShellProvider.types.ts";
import type { browserStorage } from "../shell/storage.ts";
import type { Match } from "./search-model.types.ts";
import type { useOpeners, useResults, viewOf } from "./SearchPalette.tsx";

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
export type View = ReturnType<typeof viewOf>;

/** The focus trap's key handler. */
export type TrapKey = ReturnType<typeof useModalFocus>["onKeyDown"];

/** Everything the palette's parts read: the shell, the focus trap, the typed words, the results and the openers. */
export type PaletteState = Readonly<{
  shell: ShellValue; dialog: RefObject<HTMLDivElement | null>; trapKey: TrapKey; input: RefObject<HTMLInputElement | null>;
  text: string; setText: (text: string) => void; chosen: number; setChosen: ChooseRow; results: Results; openers: Openers; onClose: PaletteAction;
}>;

/** What opening a ticket needs: the storage, the shell, the page, closing, and how a refusal is shown. */
export type OpenDependencies = { storage: ReturnType<typeof browserStorage>; shell: ShellValue; page: Page; onClose: PaletteAction; refuse: (message: string) => void };

/** The move of the active row by an arrow key: the active row, the number of rows, and how the active row is set. */
export type ChoiceMove = { active: number; count: number; setChosen: ChooseRow };

/** The props of the palette: the page it is open over, and the call that closes it. */
export type SearchPaletteProps = Readonly<{ page: Page; onClose: PaletteAction }>;

/** The props of a part that reads the palette's state. */
export type PaletteStateProps = Readonly<{ state: PaletteState }>;

/** The props of a part that reads the palette's state and what it derives from it. */
export type PaletteStateViewProps = Readonly<{ state: PaletteState; view: View }>;

/** The props of the Close button: the call that closes the palette when it is pressed. */
export type CloseButtonProps = Readonly<{ onClose: PaletteAction }>;

/** The props of the scope line: the count's text. */
export type ScopeProps = Readonly<{ count: string }>;

/** The props of the notes about Recently opened. */
export type RecentNotesProps = Readonly<{ results: Results }>;

/** The props of a refusal: its bold title, what went wrong, and the Retry it offers, when it offers one. */
export type RefusalProps = Readonly<{ title: string; sentence: string; onRetry?: PaletteAction }>;

/** The props of the centred note: its title, or null for none. */
export type NoteProps = Readonly<{ title: string | null }>;

/** The props of a grey skeleton row: the class of its title width. */
export type SkeletonRowProps = Readonly<{ width: string }>;

/** The props of one match row: the match, its place in the list, whether it is active, and what every row needs. */
export type ResultRowProps = Readonly<{ match: Match; index: number; active: boolean; context: RowContext }>;

/** The props of a row's text: the match, the words to highlight, and the meta line, or null for none. */
export type RowMainProps = Readonly<{ match: Match; query: string; meta: string | null }>;

/** The props of a row's key and title: the match and the words to highlight. */
export type RowLineProps = Readonly<{ match: Match; query: string }>;

/** The props of a row's actions: the match, the tab index of the actions, and what every row needs. */
export type RowActionsProps = Readonly<{ match: Match; tabIndex: number; context: RowContext }>;

/** The props of a text with its matched stretches highlighted: the text and the words to highlight within it. */
export type HighlightedProps = Readonly<{ text: string; query: string }>;
