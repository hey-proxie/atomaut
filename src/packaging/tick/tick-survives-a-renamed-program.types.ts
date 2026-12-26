import type { ToolGit, ToolRepository } from "../titles-git-memory/update-tool-git-memory.test.support.types.ts";

/** A host with the tool's checkout, the installed units and the launcher laid out under one temp directory. */
export type Host = { tool: string; installedDir: string; binDir: string; git: ToolGit; repository: ToolRepository };

/** The files of the release under test, made from the old ones. */
export type Release = (files: string[]) => string[];

/** One case, run with the host it is given. */
export type HostCase = (host: Host) => void;
