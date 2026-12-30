import type { ShellValue } from "../shell/ShellProvider.types.ts";
import type { WorkspaceSearch } from "./list/use-workspace-search.types.ts";
import type { BatchState, Selection } from "./queueing/use-queue-state.types.ts";
import type { usePage } from "./TicketsPage.tsx";

/** The page's held state: the filters, the list, the search, the folding, the selection, the batch, the actions and the rest that `usePage` holds. */
export type Page = ReturnType<typeof usePage>;

/** The props of the page's chrome: the header, the New ticket dialog and the Improve dialog. */
export type PageChromeProps = Readonly<{ shell: ShellValue; page: Page; newTicketOpen: boolean; setNewTicketOpen: (isOpen: boolean) => void; openNewTicket?: () => void }>;

/** The props of a part of the page that needs the shell's read values, the held state and the new ticket opener. */
export type PageShellProps = Readonly<{ shell: ShellValue; page: Page; openNewTicket?: () => void }>;

/** What the header's count is worked out from: whether the tickets read has landed, the shell's read values, and the page's held state. */
export type HeaderCountSeams = Readonly<{ loaded: boolean; shell: ShellValue; page: Page }>;

/** What the Improve dialog is opened from: whether the machine writes tickets, the config once it is read, and the page's held state. */
export type ImproveSeams = Readonly<{ writing: boolean; config: ShellValue["config"]; page: Page }>;

/** What the page's actions are given: the shell's read values, the search, the selection and the batch. */
export type UsePageActionsInputs = Readonly<{ shell: ShellValue; search: WorkspaceSearch; selection: Selection; batch: BatchState }>;

/** The props of the page's body: the held state, the shell's read values and the new ticket opener. */
export type BodyProps = Readonly<{ page: Page; shell: ShellValue; onNewTicket?: () => void }>;

/** The props of a part of the page that needs the held state and the shell's read values. */
export type PageAndShellProps = Readonly<{ page: Page; shell: ShellValue }>;
