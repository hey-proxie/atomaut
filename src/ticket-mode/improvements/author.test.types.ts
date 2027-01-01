import type { ExecResult } from "../../plugins/manifest.ts";
import type { ProposeDependencies } from "./propose.types.ts";

/** What a test changes of the dependencies: the host file's setting or "absent" for none, what the model prints and what happens while it is asked. */
export type Changes = Partial<ProposeDependencies> & Readonly<{ improvements?: object | "absent"; answer?: ExecResult; whenAsked?: () => void }>;
