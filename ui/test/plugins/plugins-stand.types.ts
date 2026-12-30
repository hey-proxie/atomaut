import type { ClaudePlugins } from "../../../src/plugins/health-report/attention.types.ts";
import type { MessagingState } from "../../../src/plugins/management/view.types.ts";
import type { PluginCheck } from "../../../src/plugins/manifest/doctor.types.ts";
import type { Fetch } from "../../src/api/request.types.ts";
import type { PluginActionDone, PluginsAnswer, SecretDone } from "../../src/api/types.ts";
import type { Failure, Request } from "../fixtures.types.ts";
import type { Files, SettingsStand } from "../settings/settings-stand.types.ts";

/** What a secret saved on the page carries (A11-445). */
export type SecretBody = Readonly<{ name: string; setting: string; value: string; base: string }>;

/** What a request to act on a plugin carries. */
export type ActionBody = Readonly<{ action: "install" | "enable" | "disable" | "uninstall"; name: string; base: string; confirmed?: boolean; settings?: Readonly<Record<string, string>> }>;

/** The plugins stand-in: the answer the page reads, and the changes a check makes to it. */
export type PluginsStand = {
  /** The answer `GET /api/plugins` gives, read each time so a check can change what the next read says. */
  answer: () => PluginsAnswer;
  fails?: Failure;
  /** Leaves `GET /api/plugins` unanswered, as a read that is slow to answer does: for ever when true, until the promise settles when it is one. */
  hold?: boolean | Promise<unknown>;
  /** The hash of the host file the page read: an action that sends any other `base` is the conflict. A check changes it to make the file change under the page. */
  base: string;
  /** Replaces the instance's own answer to an action. */
  action?: (body: ActionBody) => PluginActionDone | Failure;
  /** The instance's answer to a secret saved on the page (A11-445); by default it is stored, with no check rows. */
  secret?: (body: SecretBody) => SecretDone | Failure;
  /** The queue's failure, as an SSH instance that cannot be reached answers it: this is what turns the page to Health unknown. */
  queueFails?: Failure;
  /** The instance's state becomes `fields`, as a change on the host does, so the next call meets it. */
  change: (fields: Partial<Omit<PluginsStand, "change">>) => void;
};

/** The inputs of `answerOf`: the host file, the checks and the rest of what the answer is made of, each defaulted. */
export type AnswerOptions = Readonly<{
  host?: unknown; checks?: Readonly<Record<string, readonly PluginCheck[]>>; claude?: ClaudePlugins; note?: string; messaging?: MessagingState; refused?: readonly Readonly<{ plugin: string; why: string }>[];
  checkedAt?: string; unfinished?: boolean; checking?: boolean; platform?: string; unread?: Readonly<Record<string, string>>;
}>;

/** The status and the JSON body a plugins call is answered with. */
export type PluginReply = Readonly<{ status: number; body: string }>;

/** A plugins call as the stand-in reads it: its method and its parsed body. */
export type PluginCall = Readonly<{ method: string; body?: unknown }>;

/** The `fetch` of the plugins component checks, which also records the paths and requests it is called with. */
export type PluginsFetch = Fetch & Readonly<{ paths: string[]; requests: Request[] }>;

/** The options of `pluginsSettings`: the host and project files the view is read from, and the Settings stand-in fields to override. */
export type PluginsSettingsOptions = Partial<SettingsStand> & { files?: Files };

/** The inputs of one call to the plugins `fetch`: the call itself, the stand-ins it is answered from, and what it records into. */
export type PluginServeInputs = Readonly<{ input: RequestInfo | URL; init?: RequestInit; state: PluginsStand; inner: Fetch; settled: Fetch; paths: string[]; requests: Request[] }>;
