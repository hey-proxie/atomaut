import type { Request, Stand } from "./fixtures.types.ts";

/** What the stand-in does with an instance call: answers it, or `hold`s it, which leaves every read loading. */
export type Serving = Readonly<{ stand?: Stand; hold?: boolean }>;

/** The paths of the calls a stand-in was asked, in order, and each with its method and body in `requests`. */
export type Asked = string[] & { requests: Request[] };

/** An action that makes an instance call, such as a click. */
export type Act = () => Promise<void>;

/** What answering one instance call needs: the calls asked so far, the stand, and whether every call is held. */
export type InstanceCallInputs = Required<Serving> & Readonly<{ asked: Asked }>;
