/** The loop guard: one reboot by this tool inside 24 h is all there is. */
import type { Finding } from "../host/hang-settings.types.ts";
import type { KernelReading } from "./kernel-release-reading.types.ts";
import type { RebootRecord } from "./reboot-record.types.ts";

const DAY_MS = 24 * 60 * 60_000;

/**
 * THE LOOP GUARD, as a finding: the host was rebooted by this module inside 24 h and a newer kernel is still not running, because either the
 * boot loader chose the old one or a still newer one arrived. A second reboot would repeat the first, so it is raised instead.
 * @param record the record of the last reboot, or null
 * @param reading the kernel reading
 * @param now the current time, in ms
 */
export function stillOlderFinding(record: RebootRecord | null, reading: KernelReading, now: number): Finding | null {
  if (record === null || reading.state !== "newer" || now - record.at >= DAY_MS) return null;
  const cause = reading.installed === record.to ? "the boot loader chose the old kernel again" : `a newer kernel (${reading.installed}) arrived since`;
  return { unit: "kernel", problem: "REBOOTED INSIDE 24 H, NEWER KERNEL STILL NOT RUNNING",
    detail: `rebooted at ${new Date(record.at).toISOString()} from ${record.from} to reach ${record.to}; the host runs ${reading.running} and ${reading.installed} `
      + `is installed, so ${cause}. NO second reboot is made inside 24 h: read the boot loader's default (\`grub-editenv list\`, \`/etc/default/grub\`) and decide.` };
}
