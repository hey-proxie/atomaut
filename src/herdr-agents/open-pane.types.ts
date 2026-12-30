import type { SessionOption } from "../agents/herdr-agents.types.ts";
import type { MemoryFolderPlace } from "../ticket-mode/memory-folder/place.types.ts";

/** The options of {@link openPane}: the session, and the base the pane's private `TMPDIR` is made under (`session-temporary.ts`), when the caller gives its panes one. */
export type PaneOption = SessionOption & { tmpBase?: string; memory?: MemoryFolderPlace };

/** The options of {@link openPane} and {@link openPaneAsync}: the pane's environment and directory, then {@link PaneOption}. */
export type OpenPaneOptions = PaneOption & { env: Record<string, string>; cwd?: string; };

/** A pane that was opened: the pane to start an agent in, and the workspace it is in. */
export type OpenedPane = { pane: string; workspace: string; };

/** A pane that could not be opened, and why. */
export type PaneRefusal = { refusal: string; };

/** A pane that could not be opened, with the failure that caused the refusal. */
export type PaneRefusalCaused = { refusal: string; cause?: unknown; };

/** A refusal that names the workspace it opened, when there is one, for the caller to close. */
export type NamedWorkspaceRefusal = { refusal: string; workspace?: string; };

/** What a pane is created with: its label, environment, directory, session, and the base of its private `TMPDIR`. */
export type PaneCreateOptions = { label: string; env: Record<string, string>; cwd: string | undefined; session: string; tmpBase?: string; memory?: MemoryFolderPlace };

/** What `workspace create` answered, parsed, or the failure it was refused with. */
export type CreateAnswer = { ok: true, value: unknown } | { ok: false, err: unknown };

/** What herdr answers to `workspace create`, as far as the new pane and workspace are read from it. */
export type WorkspaceCreated = { result?: { root_pane?: { pane_id?: unknown }; workspace?: { workspace_id?: unknown } } };
