// @ts-check
/**
 * WHETHER host.json's `tool` IS THE INSTALLED VERSION (HEY-400). The `gh` wrapper runs its App token minter from the folder `tool` names, while every unit and the launcher run `current`, and moving the link does not
 * change `tool`. The doctor's row, `tool:check` and the host file's migration 3 judge it here.
 */
import { readFileSync, realpathSync } from "node:fs";
import { basename, dirname } from "node:path";
import { UNIT_SAFE_PATH } from "../../host-config/tool-and-mode-reading.ts";
import { attempt } from "../../lib/attempt.ts";
import { toolVersionAt } from "../../lib/version-folder-name.ts";

export type HostTool =
  | Readonly<{ kind: "unnamed" }>
  | Readonly<{ kind: "no-link"; tool: string }>
  | Readonly<{ kind: "link"; tool: string; link: string }>
  | Readonly<{ kind: "elsewhere"; tool: string; toolVersion: string | null; link: string; linkVersion: string | null }>;

export type HostToolReads = Readonly<{ readFile: (path: string) => string; realpath: (path: string) => string | null }>;

function textOrNothing(path: string): string {
  const read = attempt(() => readFileSync(path, "utf8"));
  return read.ok ? read.value : "";
}

/** The reads over this machine's disk. A file that cannot be read says nothing. */
export const DISK_READS: HostToolReads = { readFile: textOrNothing, realpath: (path) => realpathSync(path) };

/**
 * Why host.json's `tool` may not be `link`, or null when it may: the file's reader refuses a path a unit line cannot carry.
 * @param link the installed tool's `current` link
 */
export const linkRefusal = (link: string): string | null =>
  UNIT_SAFE_PATH.test(link) ? null : `\`tool\` may not hold a space or a systemd specifier, so it cannot be ${JSON.stringify(link)}`;

/**
 * Where host.json's `tool` stands against the installed `current` link.
 * @param host the parsed host file
 * @param link the installed tool's `current` link, or null when there is none
 * @param reads how a version is read and a path resolved
 */
export function judgeHostTool(host: unknown, link: string | null, reads: HostToolReads): HostTool {
  const tool = (host as { tool?: unknown } | null)?.tool;
  if (typeof tool !== "string") return { kind: "unnamed" };
  if (link === null) return { kind: "no-link", tool };
  if (isLink(tool, link, reads)) return { kind: "link", tool, link };
  return { kind: "elsewhere", tool, toolVersion: versionOf(tool, reads), link, linkVersion: versionOf(link, reads) };
}

/**
 * Whether `tool` is `link`: its own path, or the `current` of the same folder reached another way (a linked home, resolved by `realpath`). A version folder is not, since the next update leaves it behind.
 */
function isLink(tool: string, link: string, { realpath }: HostToolReads): boolean {
  if (tool === link) return true;
  if (basename(tool) !== basename(link)) return false;
  const folder = resolved(dirname(tool), realpath);
  return folder !== null && folder === resolved(dirname(link), realpath);
}

function resolved(path: string, realpath: HostToolReads["realpath"]): string | null {
  try {
    return realpath(path);
  } catch {
    return null;
  }
}

/** The version of the code at `folder`, resolved by `realpath` and read by `readFile`, or null when the folder is gone or says none. */
function versionOf(folder: string, { readFile, realpath }: HostToolReads): string | null {
  const real = resolved(folder, realpath);
  return real === null ? null : toolVersionAt(real, readFile);
}
