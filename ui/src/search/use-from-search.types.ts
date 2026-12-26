import type { Dispatch, SetStateAction } from "react";
import type { ShellValue } from "../shell/ShellProvider.types.ts";
import type { BatchState, Selection } from "../tickets/use-queue-state.types.ts";
import type { Handoff } from "./search-memory.types.ts";

/** A call that ends a handoff: the Tickets page has taken it. */
export type HandoffDone = () => void;

/** The ticket the Tickets page shows from search, and the view it moved to for it: the banner goes as soon as the project, the scope or the selection is not that view's. `project` is
 * undefined until the page has drawn the move, since an instance with no project picker shows the project its tickets in scope lead with, which the move to Anyone can change.
 */
// eslint-disable-next-line clean-code/ts-no-null-and-undefined -- useMoveToHandoff leaves `project` out until the page has drawn the move, and useStayOnHandoff then stores the shell's project, which is null when none is shown
export type Shown = Readonly<{ handoff: Handoff; project?: string | null; moved: boolean; ticksBefore: readonly string[] }>;

/** The banner's words and its Back to my tickets, or null while no ticket is shown from search. */
export type FromSearch = Readonly<{ key: string; sentence: string; back: () => void }> | null;

/** The banner, and why a ticket handed over from search could not be read (or null). */
export type FromSearchState = Readonly<{ banner: FromSearch; unreadable: string | null }>;

/** The page's values as the latest render saw them, read by the effects and the banner's Back through a ref. */
export type Latest = Readonly<{ shell: ShellValue; selection: Selection; batch: BatchState }>;

/** How the page's view moved to a handoff: whether a project was chosen, and the ticks it had before. */
export type MoveResult = Readonly<{ moved: boolean; ticksBefore: readonly string[] }>;

/** The setter of the ticket the page shows from search. */
export type ShownSetter = Dispatch<SetStateAction<Shown | null>>;

/** What moving to a handoff takes: the latest values, the handoff waiting, whether the shell is ready, the call that ends it, and the setter of what is shown. */
export type MoveToHandoffProps = Readonly<{ latest: { current: Latest }; pending: Handoff | null; ready: boolean; done: HandoffDone; setShown: ShownSetter }>;

/** What staying on a handoff takes: the ticket shown, the setter, and the page's project, scope and selection. */
export type StayOnHandoffProps = Readonly<{ shown: Shown | null; setShown: ShownSetter; project: ShellValue["project"]; scope: ShellValue["scope"]; selected: Selection["selected"] }>;
