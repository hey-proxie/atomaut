import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { HANG_CONF, HANG_CONF_PATH, hangConfigFindings as hangConfigFindings } from "../host-kernel-program.ts";
import { cleanHost, hostKernelSource, refusal } from "./fake-host.test.support.ts";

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
