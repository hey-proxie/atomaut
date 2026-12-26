/** What a launchd failure was doing, which picks the sentence that says what did not happen and the one command that undoes the failure. */
export type LaunchdStep = "enable" | "disable" | "stop" | "restart" | "register";

/** A launchctl command that failed: the step it was part of, the command line, and what launchctl said. */
export type LaunchdFailure = Readonly<{ step: LaunchdStep; command: string; said: string }>;

/** Says one line of a launchd job's state, such as that it was kept as it is. */
export type LineWarning = (line: string) => void;
