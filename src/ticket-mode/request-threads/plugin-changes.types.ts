import type { PluginModule } from "../../plugins/manifest/module.types.ts";
import type { PluginsAnswer } from "../plugin-settings/plugins-api.types.ts";
import type { ToRequests } from "../thread-messages.types.ts";

/** What the stand-in plugin's next check does: pass, never finish, or wait until the test releases it. */
export type Behaviour = "pass" | "late" | "held";

/** The stand-in linear plugin both threads share: what its next check does, how many checks ran, and the releases of the held ones. */
export type Plugin = { next: Behaviour; runs: number; releases: (() => void)[] };

/** What a request of the page is answered with: its status and its body. */
export type Answered<T> = Readonly<{ status: number; body: T }>;

/** The body of a saved secret, or of a refusal. */
export type SecretBody = { checks: { detail: string; ok: boolean }[] | null; unread: string | null; checkedAt: string | null; said?: string; error?: string };

/** The stand-in plugin, its module, and what sets what its next check does. */
export type SharedPlugin = Readonly<{ plugin: Plugin; module: PluginModule; setNext: (next: Behaviour) => void }>;

/** A listener of what the stand-in board thread answers. */
export type BoardListener = (message: ToRequests) => void;

/** What a wait is for. */
export type Condition = () => boolean | Promise<boolean>;

/** A started instance, as the tests drive it. */
export type Instance = Readonly<{
  plugin: Plugin; setNext: SharedPlugin["setNext"]; logged: string[]; board: Readonly<{ answered: () => number; holdAnswers: () => () => void }>; keyFile: string; stop: () => void;
  ask: <T>(path: string, body?: object) => Promise<Answered<T>>; read: () => Promise<PluginsAnswer>; linear: () => Promise<PluginsAnswer["concerns"][number]["plugins"][number]>;
  save: (value: string) => Promise<Answered<SecretBody>>; settled: () => Promise<void>;
}>;

/** What a test does with a started instance. */
export type InstanceHolds = (started: Instance) => Promise<void>;
