import type { RunKnowledge } from "./run-knowledge.types.ts";
import type { Applies } from "../config-schema/config-schema.types.ts";
import type { DecisionDependencies } from "../decisions/decision-route.types.ts";
import type { FileSystem } from "./settings-edit.types.ts";
import type { View } from "./settings-view.types.ts";
import type { PathExists } from "./index.types.ts";

/** What the routes read and write through: the host file, the queue file (which says whether `tickets.max` is in force), the page's view, a stat, and the tracker the decision is recorded in. */
export type SettingsKeyDependencies = Readonly<{
  hostPath: string;
  queuePath?: string;
  view: () => Promise<View>;
  exists: PathExists;
  decision: DecisionDependencies;
  fs?: FileSystem;
  /** The runs on a version that does not know a key being set (HEY-399). Absent, none is named. */
  runKnowledge?: (key: string, value: unknown) => Promise<RunKnowledge>;
}>;

/** One setting as the read answers it: the page's words for its value, masked for a secret, where it comes from, and when a change to it is in force (null for a key the page does not change). */
export type KeyRow = Readonly<{ key: string; file: string; value: string; source: string; state: string; masked: boolean; applies: Applies | null; inForce: string | null; why: string | null }>;

/** What `GET /api/settings/keys` answers: the rows at or under `path` (every row when it names none), and, when none is, up to five keys that share its first segment. */
export type KeysRead = Readonly<{ path: string | null; rows: readonly KeyRow[]; near: readonly string[] }>;

/** What `POST /api/settings/set` answers: the change as previewed, and whether it was written, with its backup and the Decisions heading when it was. */
export type KeySet = Readonly<{ key: string; old: string; new: string; changed: boolean; applies: Applies; inForce: string; dangerous: string | null; written: boolean; ticket: string; heading?: string; backup?: string }> & RunKnowledge;

/** The answer of a set before it is written: the change as previewed, without whether it was written. */
export type KeyAnswer = Omit<KeySet, "written">;

/** A request body as the set and read routes take it: its fields are checked before use. */
export type Body = Readonly<Record<string, unknown>>;

/** The route's answer: a status and its body. */
export type Answer = [number, unknown];

/** A refusal's body: the words the page shows. */
export type ErrorBody = Readonly<{ error: string }>;

/** The request a settings route is given: its HTTP method, path, parsed body and query string. */
export type SettingsKeyRequest = Readonly<{ method: string; path: string; body: Body; query: URLSearchParams }>;

/** A setting's key and the value it is set to. */
export type SettingChange = Readonly<{ key: string; value: unknown }>;

/** What a Decisions entry of a set says: the key, its old and new value in the preview's words, and the reason the person gave. */
export type DecisionTextRequest = Readonly<{ key: string; old: string; now: string; reason: string | undefined }>;

/** What the decision recorded answers: the heading it is filed under. */
export type DecisionRecord = Readonly<{ heading: string }>;

/** What a set does once its preview has passed: the dependencies, the request body, the change, the file's base and the answer. */
export type RecordThenSaveRequest = Readonly<{ dependencies: SettingsKeyDependencies; body: Body; change: SettingChange; base: string; answer: KeyAnswer }>;

/** What saving the change after its decision is given: the dependencies, the change, the file's base, the answer and the decision's heading. */
export type SaveAfterDecisionRequest = Readonly<{ dependencies: SettingsKeyDependencies; change: SettingChange; base: string; answer: KeyAnswer; heading: string }>;
