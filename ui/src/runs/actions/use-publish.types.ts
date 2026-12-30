import type { Dispatch, SetStateAction } from "react";

import type { Client } from "../../api/client.ts";

/** What a Publish press does, and what it last said. */
export type Publisher = Readonly<{
  /** True while a post is out: the Publish controls wait for the answer. */
  busy: boolean;
  /** The server's sentence for the last post it refused, or null. */
  refusal: string | null;
  clearRefusal: () => void;
  /** Posts `{ keys }` to `/api/publish` and has the shell read the queue again. Resolves true when the server accepted it. */
  didPublish: (keys: readonly string[]) => Promise<boolean>;
}>;

/** The inputs of the Publish hook: the client that posts the request, and the call that has the shell read the queue again. */
export type UsePublishProps = Readonly<{ client: Client; refresh: () => void }>;

/** The inputs of one post of the ticked runs: the client, the keys, the refresh, and the state a post sets. */
export type PostKeysProps = Readonly<{ client: Client; keys: readonly string[]; refresh: () => void; setBusy: Dispatch<SetStateAction<boolean>>; setRefusal: Dispatch<SetStateAction<string | null>> }>;

/** The ticks of the Runs page. */
export type Picked = Readonly<{ keys: readonly string[]; toggle: (key: string) => void; clear: () => void; remove: (keys: readonly string[]) => void }>;

/** A dismissable sentence: the sentence still shown, and the call that hides it until it changes. */
export type Dismissable = Readonly<{ shown: string | null; dismiss: () => void }>;
