/** `git` run in `cwd`. Every call names its checkout: a `git` that names none asks whichever repository the process is in. */
export type Git = (cwd: string, arguments_: string[]) => Promise<string>;
