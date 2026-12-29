/** The options of rewriting the daemon's settings: its state directory, its settings file, and the settings as they are now. */
export type DaemonSettingsOff = { daemonState: string; file: string; settings: DaemonSettings };

/** The daemon's settings file: its `updater` block is read and rewritten, every other key is kept. */
export type DaemonSettings = { updater?: { autoUpdateEnabled?: unknown }; [key: string]: unknown };
