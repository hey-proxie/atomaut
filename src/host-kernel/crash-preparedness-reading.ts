/**
 * The crash readings of `host:check`: the crash records this user can read in the pstore archive, and whether kdump has loaded its capture kernel. Each returns its findings and reads only through the host reads it is given.
 */
import { join } from "node:path";
import { asRoot, codeOf, describe, pathOf, standing, type Finding, type HostReads } from "../hang-settings.ts";

const KDUMP_LOADED_PATH = "/sys/kernel/kexec_crash_loaded";

const KDUMP_APPLY = "sudo sed -i 's/^USE_KDUMP=0/USE_KDUMP=1/' /etc/default/kdump-tools && sudo systemctl restart kdump-tools";

export const PSTORE_ROOT = "/var/lib/systemd/pstore";

const PSTORE_APPLY = `sudo setfacl -R -m g:adm:rX -m d:g:adm:rX ${PSTORE_ROOT} /var/crash`;

/**
 * CRASH RECORDS THIS USER CAN READ. A refusal on the archive or on any file of its newest record is the finding, since a diagnosis would then need root; an archive that is
 * not there holds no record, so it is not one. Any other failure is `NOT READ`. The finding names the path the file system refused.
 * @param reads the host reads
 */
export function crashRecordsFindings(reads: HostReads): Finding[] {
  const failure = firstUnreadPstoreRecord(reads);
  return failure === null ? [] : pstoreFailureFindings(failure);
}

function firstUnreadPstoreRecord(reads: HostReads): { at: string; cause: unknown } | null {
  let at = PSTORE_ROOT;
  try {
    for (const record of newestPstoreRecords(reads)) {
      at = record;
      reads.readFile(record);
    }
    return null;
  } catch (cause) { return { at: pathOf(cause) ?? at, cause }; }
}

function pstoreFailureFindings({ at, cause }: { at: string; cause: unknown }): Finding[] {
  if (codeOf(cause) === "ENOENT" && at === PSTORE_ROOT) return [];
  if (codeOf(cause) !== "EACCES" && codeOf(cause) !== "EPERM") return [standing("crash records", "NOT READ", `the crash records under ${PSTORE_ROOT} could not be checked (${describe(cause)}).`)];
  return [asRoot(standing("crash records", "CRASH RECORDS NOT READABLE", `${at} is refused to this user, so the next crash needs root to diagnose. As root: \`${PSTORE_APPLY}\`.`), PSTORE_APPLY)];
}

/**
 * The files of the newest numbered folder that holds any, under the pstore archive (`<boot stamp>/<nnn>/<file>`), newest first by number and not by spelling. systemd-pstore writes the
 * directories world-readable and the FILES 0600 root, so listing the archive proves nothing: the files are what get opened. An entry that is not a folder is passed over.
 * @param reads the host reads
 * @param reads.listDir lists the names in a folder
 * @param root the archive folder to search
 */
export function newestPstoreRecords({ listDir }: HostReads, root: string = PSTORE_ROOT): string[] {
  const walk = (dir: string, depth: number): string[] => {
    const names = newestFirst(listDir(dir));
    if (depth === 0) return names.map((name) => join(dir, name));
    for (const name of names) {
      const found = walkDeeper({ dir, name, depth, walk });
      if (found !== null) return found;
    }
    return [];
  };
  return walk(root, 2);
}

function newestFirst(names: string[]): string[] {
  return [...names].sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));
}

function walkDeeper({ dir, name, depth, walk }: { dir: string; name: string; depth: number; walk: (dir: string, depth: number) => string[]; }): string[] | null {
  try {
    const found = walk(join(dir, name), depth - 1);
    return found.length > 0 ? found : null;
  } catch (cause) {
    if (codeOf(cause) === "ENOTDIR") return null;
    throw cause;
  }
}

/**
 * KDUMP LOADED: `/sys/kernel/kexec_crash_loaded` reads 1 once `kdump-tools` has loaded the capture kernel. Without it the next crash leaves the pstore excerpt and no dump.
 * @param reads the host reads
 * @param reads.readFile reads a file as text
 */
export function kdumpFindings({ readFile }: HostReads): Finding[] {
  const read = readKdumpFlag(readFile);
  if ("unread" in read) return [standing("kdump", "NOT READ", `${KDUMP_LOADED_PATH} could not be read (${read.unread}), so whether kdump is loaded is unknown, not "yes".`)];
  const loaded = read.value;
  if (loaded === "1") return [];
  return [asRoot(standing("kdump", "KDUMP NOT LOADED",
    `${KDUMP_LOADED_PATH} reads ${loaded}: the next crash leaves the pstore excerpt and no full dump. As root: \`${KDUMP_APPLY}\`; then \`cat ${KDUMP_LOADED_PATH}\` reads 1.`), KDUMP_APPLY)];
}

function readKdumpFlag(readFile: HostReads["readFile"]): { value: string } | { unread: string } {
  try {
    return { value: readFile(KDUMP_LOADED_PATH).trim() };
  } catch (cause) {
    return { unread: describe(cause) };
  }
}
