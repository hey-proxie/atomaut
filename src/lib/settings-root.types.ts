/** A project of a host file: its `id`, when it has one, and the root its settings are read from, which is its `settings` or else its `checkout`. */
export type SettingsRoot = Readonly<{ id: string | null; root: string }>;

/** A project's two folders: `checkout`, the repository, and `settings`, the root of its `.agent-org/` (the same folder unless they are kept apart). */
export type DeclaredFolders = { checkout: string; settings: string; };

/** Reads the file at a path and returns its text. */
export type HostFileReader = (path: string) => string;

/** The options of `settingsRootOf`: the environment whose `ATOMAUT_HOST` names the host file, and the reader of that file. */
export type SettingsHostRead = { env?: Record<string, string | undefined>; read?: HostFileReader; };

/** The `projects` of a host file as they are written on disk: each may name an `id`, a `settings` folder and a `checkout`, all untrusted until checked. */
export type HostFileProjects = { projects?: Array<{ id?: unknown; settings?: unknown; checkout?: unknown; }>; };
