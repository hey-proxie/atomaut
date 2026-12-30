import type { LineSink } from "../chats.types.ts";
import type { Github } from "../sources/readers/repository.types.ts";

/** What the host readers are built from: the checkout, its home, a line sink and an optional GitHub reader. */
export type HostReadersNeed = {
  root: string;
  home: string;
  env: Readonly<Record<string, string | undefined>>;
  err: LineSink;
  github: Github;
};
