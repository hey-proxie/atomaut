/** Reads the text of `/proc/<pid>/stat`, and throws when the process is gone. */
export type ProcessStatRead = () => string;
