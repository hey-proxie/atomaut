import type { Microphone } from "../helper-link/helper-client.types.ts";
import type { FakeHelper } from "./fake-helper.ts";

/** What a fake helper does: its protocol version, microphone grant, the input it names, and how long a play lasts. */
export type FakeHelperOptions = Readonly<{
  version?: number; microphone?: Microphone;
  /** The input `status` names once a capture has been opened: the device the helper last recorded from. */
  input?: string;
  /** How long a play lasts before it ends by itself; `Infinity` until it is stopped. */
  playMs?: number;
}>;

/** One request line the fake helper received: its operation, and what it carries. */
export type Request = Readonly<Record<string, unknown>>;

/** What removes one test directory. */
export type DirectoryRemover = (directory: string) => void;

/** What a test made and what must be removed after it: its directories, and the helper it started. */
export type MadeFakes = { directories: string[]; helper: FakeHelper | null };
