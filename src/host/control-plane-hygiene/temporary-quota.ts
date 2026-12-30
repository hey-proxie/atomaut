/** This user's quota on `/tmp`: how it is read, what it comes to, and its row of the report. */
import { execFileSync } from "node:child_process";
import { statfsSync } from "node:fs";

import { humanMb } from "./disk-usage.ts";
import type { MountOptionsRead, QuotaRead, QuotaReading, QuotaVerdict, ReadQuota, UsedVerdict, UserQuota } from "./temporary-quota.types.ts";

const TMP = "/tmp";

const KIB = 1024;

/** A user this far into its quota is CONSTRAINED before it is exhausted: a test that clones a worktree
 * needs tens of MB, and the next session's scratchpad needs more than that. */
const QUOTA_CONSTRAINED_AT = 0.9;

/**
 * No `quota`/`repquota` binary is installed on the host, so the quota is read the way those tools would: `quotactl_fd` (syscall 443, the same number on every architecture), asked
 * for Q_GETQUOTA (0x800007 << 8 | USRQUOTA) on an fd of the mount. It needs no privilege for one's own uid.
 * The struct opens with three u64s: hard limit and soft limit in 1 KiB blocks, then bytes in use.
 */
export const QUOTACTL_PY = [
  "import ctypes, json, os, struct, sys",
  "libc = ctypes.CDLL(None, use_errno=True)",
  "buf = ctypes.create_string_buffer(112)",
  "fd = os.open(sys.argv[1], os.O_RDONLY)",
  "if libc.syscall(443, fd, (0x800007 << 8) | 0, int(sys.argv[2]), buf) != 0:",
  "    print(json.dumps({'error': os.strerror(ctypes.get_errno())}))",
  "else:",
  "    hard, soft, used = struct.unpack_from('QQQ', buf.raw)",
  "    print(json.dumps({'hardKb': hard, 'softKb': soft, 'usedBytes': used}))",
].join("\n");

/** The `/tmp` quota row of the report. `read` is injectable so a test never touches the real host.
 * @returns
 */
export function temporaryQuotaRow(read: ReadQuota = readTemporaryQuota): [string, string, string] {
  const reading = read(TMP);
  const verdict = classifyTemporaryQuota(reading);
  const dfNote = reading.dfFreeBytes === null ? "" : `; df shows ${humanMb(reading.dfFreeBytes)} free`;
  return [`${TMP} user quota`, `${verdict.state} -- ${verdict.detail}${dfNote}`,
    "RULE: read the QUOTA, never `df` (#2220): at 80% and 3.1 GB free a 50 MB write was refused, and the "
    + "only symptom was unrelated test files that build git sandboxes under /tmp going red. EXHAUSTED or "
    + "CONSTRAINED means those reds are the host's, not the change's; clearing abandoned session scratchpads "
    + "under /tmp/claude-<uid> that no live session holds is a HOST act -- this report never deletes. NOT "
    + "MEASURABLE is not a pass: no quota and a fine quota are different answers."];
}

/**
 * What the host says about the quota on `path`, each part read separately so a part that could not be read is
 * `null` rather than a guess. The df figure is only the contrast, and the verdict never reads it. `exec` is injectable: a test that shells out to the real `/tmp` reports whatever
 * the host happens to be that minute.
 * @param path the directory whose mount is read
 * @param exec runs a host command, injectable for a test
 */
export function readTemporaryQuota(path: string = TMP, exec: typeof execFileSync = execFileSync): QuotaReading {
  const mount = mountOptionsOf(path, exec);
  if (mount.quotaError !== null) return { mountOptions: null, quota: null, quotaError: mount.quotaError, dfFreeBytes: null };
  const dfFreeBytes = dfFreeBytesOf(path);
  const { quota, quotaError } = quotaOf(path, exec);
  return { mountOptions: mount.mountOptions, quota, quotaError, dfFreeBytes };
}

function mountOptionsOf(path: string, exec: typeof execFileSync): MountOptionsRead {
  try {
    return { mountOptions: String(exec("findmnt", ["-no", "OPTIONS", "-T", path], { encoding: "utf8" })).trim(), quotaError: null };
  } catch (error) {
    return { mountOptions: null, quotaError: `findmnt failed: ${errorLine(error)}` };
  }
}

function dfFreeBytesOf(path: string): number | null {
  try {
    const fs = statfsSync(path);
    return fs.bavail * fs.bsize;
  } catch {
    return null;
  }
}

function quotaOf(path: string, exec: typeof execFileSync): QuotaRead {
  try {
    const output = exec("python3", ["-c", QUOTACTL_PY, path, String(process.getuid?.() ?? -1)], { encoding: "utf8" });
    return quotaFromOutput(String(output));
  } catch (error) {
    return { quota: null, quotaError: `python3 quotactl_fd failed: ${errorLine(error)}` };
  }
}

function quotaFromOutput(out: string): QuotaRead {
  const parsed = JSON.parse(out);
  return parsed.error ? { quota: null, quotaError: `quotactl_fd: ${parsed.error}` } : { quota: parsed, quotaError: null };
}

function errorLine(cause: unknown) {
  return String(Error.isError(cause) ? cause.message : cause).split("\n", 1)[0];
}

const notMeasurable = (why: string) => ({ state: ("NOT MEASURABLE" as const), detail: why });

/**
 * EXHAUSTED | CONSTRAINED | OK | NOT MEASURABLE, from the QUOTA alone. `dfFreeBytes` is deliberately never
 * consulted: a verdict that read it would reproduce the blindness this exists to fix. NOT MEASURABLE is not a
 * pass -- "no quota" and "quota fine" are different answers and only one of them is healthy.
 * It is a diagnostic for a host that has a quota, so a host without one reads NOT MEASURABLE.
 * @param reading the mount options, quota and df figure read for the path
 */
export function classifyTemporaryQuota(reading: QuotaReading): QuotaVerdict {
  if (reading.mountOptions === null) return notMeasurable(reading.quotaError ?? "the mount options could not be read");
  if (!reading.mountOptions.split(",").includes("usrquota")) return notMeasurable("the mount declares no usrquota");
  if (reading.quota === null) return notMeasurable(reading.quotaError ?? "the quota could not be read");
  const limits = [reading.quota.hardKb, reading.quota.softKb].filter((kb) => kb > 0);
  if (limits.length === 0) return notMeasurable("usrquota is on but no limit is set for this user");
  return usedVerdict(reading.quota, limits);
}

function usedVerdict(quota: UserQuota, limits: number[]): UsedVerdict {
  const limitBytes = Math.min(...limits) * KIB;
  const usedFraction = quota.usedBytes / limitBytes;
  const detail = `${humanMb(quota.usedBytes)} of ${humanMb(limitBytes)} used (${(usedFraction * 100).toFixed(0)}%)`;
  if (usedFraction >= 1) return { state: "EXHAUSTED", detail };
  return { state: usedFraction >= QUOTA_CONSTRAINED_AT ? "CONSTRAINED" : "OK", detail };
}
