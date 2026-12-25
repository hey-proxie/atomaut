import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { describe, test } from "node:test";

import { HANG_APPLY, HANG_CONF, HANG_CONF_PATH, HANG_SETTINGS, hangConfFindings as hangConfigFindings } from "../host-kernel.ts";
import { cleanHost, hostKernelSource, refusal } from "./fake-host.test.support.ts";

function assertHangConfigRefused(entry: string, other: string) {
  const run = spawnSync(process.execPath, [entry, "--hang-conf", other], { encoding: "utf8", timeout: 60_000 });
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

  test("`--hang-conf` beside another flag is refused, not silently preferred: --reboot and --read-back do not run, and nothing is printed", () => {
    const entry = fileURLToPath(new URL("../host-kernel.ts", import.meta.url));
    for (const other of ["--reboot", "--read-back"]) {
      assertHangConfigRefused(entry, other);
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

describe("the hang settings file: what differs from it", () => {
  test("a file that is absent, or that adds a setting, differs; comments and spacing do not", () => {
    assert.match(hangConfigFindings(cleanHost({ [HANG_CONF_PATH]: null }))[0].detail, /does not exist/);
    assert.match(hangConfigFindings(cleanHost({ [HANG_CONF_PATH]: `${HANG_CONF}kernel.hung_task_panic = 1\n` }))[0].detail, /sets kernel\.hung_task_panic/);
    const respaced = HANG_CONF.replaceAll(/^#.*$/gm, "# other words").replaceAll(' = ', "=");
    assert.deepEqual(hangConfigFindings(cleanHost({ [HANG_CONF_PATH]: respaced })), []);
  });

  test("a refused read is NOT READ, never clear; a refused read next to a real difference is still the difference", () => {
    const refused = hangConfigFindings(cleanHost({ [HANG_CONF_PATH]: refusal(HANG_CONF_PATH), "/proc/sys/kernel/panic": refusal("/proc/sys/kernel/panic") }));
    assert.equal(refused.length, 1);
    assert.equal(refused[0].problem, "NOT READ");
    assert.match(refused[0].detail, /EACCES/);
    const both = hangConfigFindings(cleanHost({ [HANG_CONF_PATH]: refusal(HANG_CONF_PATH), "/proc/sys/kernel/softlockup_panic": "1\n" }));
    assert.equal(both[0].problem, "HANG SETTINGS DIFFER");
    assert.match(both[0].detail, /NOT READ/);
  });

  test("no code path of the module writes the file: the only writes are the reboot record's, and the text is only ever printed", () => {
    const source = hostKernelSource();
    const code = source.split("\n").filter((line) => !/^\s*(\/\/|\*|\/\*)/.test(line)).join("\n");
    assert.equal((code.match(/writeFileSync\(/g) ?? []).length, 1, "recordStore's write");
    assert.equal((code.match(/\b(rmSync|mkdirSync|appendFileSync|renameSync|copyFileSync)\(/g) ?? []).length, 2, "recordStore's rmSync and mkdirSync");
    assert.doesNotMatch(code, /writeFileSync\([^)]*HANG_CONF_PATH/);
  });
});
