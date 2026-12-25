import type { TestFileInfo } from "@rstest/core";

/** The file a test run starts or ends, as the reporter names it: its path and its project. */
export type InFile = Pick<TestFileInfo, "testPath" | "project">;

/** A test that has started and not ended: its name, its file and when it started, in milliseconds. */
export type RunningTest = Readonly<{ name: string; file: string; since: number }>;

/** The failures that share a first line of message: how many there are, and one example's line. */
export type FailureGroup = { count: number; readonly example: string };
