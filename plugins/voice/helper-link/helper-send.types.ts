import type { FakeHelperOptions } from "../fakes/fake-helper.types.ts";

/** What a test of the helper's sends hears: the strings a listener intended, and what it forwarded. */
export type Heard = Readonly<{ intents: string[]; forwarded: string[] }>;

/** The options of a test voice: the project's `messaging` settings, a Whisper transcript, and the fake helper's options. */
export type VoiceSetup = FakeHelperOptions & Readonly<{ settings?: Record<string, unknown>; transcript?: string }>;
