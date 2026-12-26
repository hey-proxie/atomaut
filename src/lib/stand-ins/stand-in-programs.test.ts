// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- every program named here is answered in this process; nothing is started
/** The stand-in in front of `node:child_process` itself. That it answers as a real program does is `stand-in-programs.e2e.test.ts`'s. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { promisify } from "node:util";
import { answeringPrograms, answeringProgramsSync, childProcessNow as childProcess } from "./stand-in-programs.test.support.ts";
import type { StandIn } from "./stand-in-programs.test.support.types.ts";

const says = (stdout: string): StandIn => () => ({ stdout });
const asked = () => childProcess.execFileSync("gh", ["api", "x"], { encoding: "utf8" });
const nobody: StandIn = () => undefined;
const echo: StandIn = ({ file, args, input, cwd }) => ({ stdout: `${file} ${args.join(" ")} [${input}] ${cwd}` });

test("a program nobody answered fails the run, naming what was asked, even when the code swallowed the failure", async () => {
  assert.throws(() => answeringProgramsSync(nobody, () => childProcess.spawnSync("gh", ["api", "x"])), /no stand-in answered: gh api x/);
  await assert.rejects(answeringPrograms(nobody, async () => {
    await Promise.allSettled([promisify(childProcess.execFile)("herdr", ["status"])]);
  }), /no stand-in answered: herdr status/);
});

test("a stand-in inside another replaces it, and the one before is back when it ends", () => {
  answeringProgramsSync(says("outer"), () => {
    assert.equal(answeringProgramsSync(says("inner"), asked), "inner");
    assert.equal(asked(), "outer");
    assert.throws(() => answeringProgramsSync(() => ({ status: 1 }), asked), /Command failed/);
    assert.equal(asked(), "outer", "also when the inner run threw");
  });
});

test("synchronous and asynchronous calls are both answered, by the program's base name, arguments, input and directory", async () => {
  await answeringPrograms(echo, async () => {
    assert.equal(childProcess.execFileSync("/usr/bin/gh", ["a"], { encoding: "utf8", input: "in", cwd: "/tmp" }), "gh a [in] /tmp");
    assert.equal(childProcess.spawnSync("herdr", ["b"], { encoding: "utf8", cwd: "/" }).stdout, "herdr b [] /");
    assert.deepEqual(await promisify(childProcess.execFile)("node", ["c"], { cwd: "/" }), { stdout: "node c [] /", stderr: "" });
  });
});

test("a program answered with an error code did not finish: no status, and the error carries the code", () => {
  answeringProgramsSync(() => ({ error: "ETIMEDOUT" }), () => {
    const ran = childProcess.spawnSync("gh", []);
    assert.deepEqual([ran.status, ran.signal, (ran.error as NodeJS.ErrnoException).code], [null, "SIGTERM", "ETIMEDOUT"]);
    assert.throws(() => childProcess.execFileSync("gh", []), { code: "ETIMEDOUT" });
  });
});

test("`spawn` is not fronted, so a program started with it is started and counted", () => {
  const before = childProcess.spawn;
  answeringProgramsSync(says(""), () => assert.equal(childProcess.spawn, before));
});
