import type { EventSourceRow } from "../../../src/ticket-mode/change-hints/event-source.types.ts";
import type { Answer } from "./answer.types.ts";
import type { Fetch } from "./request.types.ts";
import type { Change, EditFile, PluginActionRequest, RunChoice } from "./types.ts";

/** What a queued run is started with: the model and effort, and whether it is planned first. */
export type QueueRequest = RunChoice & Readonly<{ plan?: boolean }>;

/** The body of a new-ticket request, as `writerBody` in `board-view.ts` builds it from the form. */
export type WriterRequest = Readonly<Record<string, string>>;

/** A secret typed on the Plugins page (A11-445): the plugin, its setting, the value, and the hash of the plugin's file as the page read it. The answer never carries the value. */
export type SecretRequest = Readonly<{ name: string; setting: string; value: string; base: string }>;

/** A Settings save: the edit, the file's hash as the page read it, and the warnings the person confirmed. */
export type SettingsSave = Readonly<{ file: EditFile; changes: readonly Change[]; base: string; confirmed?: readonly string[] }>;

/** A plugin action; `confirmed` is for an uninstall, or an install that replaces another plugin. */
export type PluginRequest = Omit<PluginActionRequest, "confirmed"> & Readonly<{ confirmed?: boolean }>;

/** A read: the signal of the poll that asked, so a connection change drops the answer. It names its path, under which the tab keeps its answer (`session-cache.ts`). */
export type Read<T> = ((signal?: AbortSignal) => Promise<Answer<T>>) & Readonly<{ path: string }>;

/** The options of the client: the fetch the calls use. */
export type ClientOptions = Readonly<{ fetch?: Fetch }>;

/** The answer of a call that stored what it was sent: the reported page report or draw. */
export type StoredAck = { stored: true; };

/** The health answer: the event sources of the change hints, when the instance has them. */
// eslint-disable-next-line clean-code/ts-no-null-and-undefined -- an instance from before the field sends no eventSources key (ui/src/settings/EventSources.tsx:24), while this release's health route writes null when it has no rows (src/ticket-mode/health-route.ts:128)
export type HealthView = Readonly<{ eventSources?: readonly EventSourceRow[] | null }>;

/** One request a test's fake `fetch` recorded: its URL and its init. */
export type RecordedRequest = { url: string; init: RequestInit };
