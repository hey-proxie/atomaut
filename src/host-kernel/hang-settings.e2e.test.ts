import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { describe, test } from "node:test";
import { fileURLToPath } from "node:url";

import { HANG_APPLY, HANG_CONF, HANG_CONF_PATH, HANG_SETTINGS, hangConfigFindings, main } from "../host-kernel-program.ts";
import { asProgram, inProcess } from "../lib/stand-ins/in-process-command.test.support.ts";
import { cleanHost } from "./fake-host.test.support.ts";

/** `--hang-conf` beside `other` ends 1, prints nothing and says to run it alone. */
async function assertHangConfigRefused(other: string) {
  const entry = new URL("../host-kernel.ts", import.meta.url);
  const run = await inProcess(asProgram(entry, ["--hang-conf", other], () => main()));
  assert.equal(run.status, 1, other);
  assert.equal(run.stdout, "", other);
  assert.match(run.stderr, /run it alone/, other);
}

const settingLines = (text: string) => text.split("\n").filter((line) => line.trim() !== "" && !line.startsWith("#"));

describe("the hang settings file: its text, and the drift from it", () => {
  test("the text holds exactly the four settings, with softlockup_panic = 0, and no hung_task_panic", () => {
    assert.deepEqual(settingLines(HANG_CONF), ["kernel.softlockup_panic = 0", "kernel.panic_on_rcu_stall = 1", "kernel.panic_on_oops = 1", "kernel.panic = 10"]);
    assert.doesNotMatch(HANG_CONF, /hung_task_panic\s*=/);
    assert.doesNotMatch(HANG_CONF, /softlockup_panic\s*=\s*1/);
  });

  test("each setting is preceded by its reason, and the header says why the file exists and why softlockup_panic changed", () => {
    const lines = HANG_CONF.split("\n");
    for (const { key, value, reason } of HANG_SETTINGS) assert.equal(lines[lines.indexOf(`kernel.${key} = ${value}`) - 1], `# ${reason}`, key);
    assert.match(lines.slice(0, 3).join("\n"), /#3846/);
    assert.match(lines.slice(0, 3).join("\n"), /A11-279/);
  });

  test("`--hang-conf` prints that text and nothing else, and does not write the file", () => {
    const printed = execFileSync(process.execPath, [fileURLToPath(new URL("../host-kernel.ts", import.meta.url)), "--hang-conf"], { encoding: "utf8", timeout: 60_000 });
    assert.equal(printed, HANG_CONF);
    assert.equal(HANG_CONF.endsWith("\n"), true);
  });

  test("`--hang-conf` beside another flag is refused, not silently preferred: --reboot and --read-back do not run, and nothing is printed", async () => {
    for (const other of ["--reboot", "--read-back"]) {
      await assertHangConfigRefused(other);
    }
  });

  test("the control: a host whose file is the printed text and whose live values equal it raises nothing", () => {
    assert.deepEqual(hangConfigFindings(cleanHost()), []);
  });

  test("the file the host has today (softlockup_panic = 1, live 1) raises HANG SETTINGS DIFFER with the command that applies the text", () => {
    const today = "kernel.softlockup_panic = 1\nkernel.panic_on_rcu_stall = 1\nkernel.panic_on_oops = 1\nkernel.panic = 10\n";
    const [finding, ...rest] = hangConfigFindings(cleanHost({ [HANG_CONF_PATH]: today, "/proc/sys/kernel/softlockup_panic": "1\n" }));
    assert.equal(finding.problem, "HANG SETTINGS DIFFER");
    assert.match(finding.detail, /the file has kernel\.softlockup_panic = 1, wanted 0/);
    assert.match(finding.detail, /kernel\.softlockup_panic is 1 now, wanted 0/);
    assert.ok(finding.detail.includes(HANG_APPLY), "the exact root command");
    assert.equal(HANG_APPLY, "node src/host-kernel.ts --hang-conf | sudo tee /etc/sysctl.d/90-a11ign-hang.conf && sudo sysctl --system");
    assert.deepEqual(rest, []);
  });

  test("a live value that differs while the file is right is raised (a value set by hand is gone at the next boot), and the file alone differing is raised too", () => {
    const live = hangConfigFindings(cleanHost({ "/proc/sys/kernel/softlockup_panic": "1\n" }));
    assert.equal(live[0].problem, "HANG SETTINGS DIFFER");
    assert.doesNotMatch(live[0].detail, /the file has/);
    const file = hangConfigFindings(cleanHost({ [HANG_CONF_PATH]: HANG_CONF.replace("kernel.panic = 10", "kernel.panic = 0") }));
    assert.match(file[0].detail, /the file has kernel\.panic = 0, wanted 10/);
    assert.doesNotMatch(file[0].detail, /now, wanted/);
  });

});
