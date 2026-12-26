/** A scene that a test runs inside a temporary folder: it is handed the folder it may write into. */
export type TemporaryRootScene = (root: string) => void;

/** A scene that a test runs on a temporary log: it is handed the path of the log. */
export type TemporaryLogScene = (logPath: string) => void;
