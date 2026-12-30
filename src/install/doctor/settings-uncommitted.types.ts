import type { SettingsRoot } from "../../lib/state-files/settings-root.types.ts";

/** Runs `git` with `args` in `root` and answers its exit status and output, without holding the event loop: the board reads the doctor's figures on its own thread. */
export type GitRead = (root: string, arguments_: readonly string[]) => Promise<Readonly<{ status: number | null; stdout: string }>>;

/** A settings root of a project that the host file names. */
export type NamedSettingsRoot = SettingsRoot & { readonly id: string };
