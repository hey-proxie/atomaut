// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh
/**
 * The identity checks run for real: `host:check` and `host:install` as programs on a temp HOME, and git itself beside the stand-in the unit tests read a config with. Nothing here spawns `gh` or reaches the network.
 */

import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { PROJECT_ROOT, TOOL_ROOT } from "../host-units-project.ts";
import { helperFile, PERMISSION_BITS, RWX_R_X_R_X, inTemporaryDirectory } from "../host-units/host-units-fixture.ts";
import { gitConfigStandIn } from "../host-units/git-config.test.support.ts";
import { ROW_REVIEW_SKILL_FILES, ROW_REVIEW_SKILL_SOURCE } from "../../host-units/gh-wrapper-and-notes.ts";
import { defaultGitConfig } from "../../host-units/host-drift-findings-and-notes/git-identity-notes.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { compareCodeUnits } from "../../lib/code-unit-order.ts";
import { answeringProgramsSync } from "../../lib/stand-ins/stand-in-programs.test.support.ts";
import type { ProblemEntry, UnitEntry, UnitProblemEntry } from "../host-units/index.types.ts";

/**
 * Drops the notes about the persistent seats and the kernel, which the install does not change.
 *
 * @param notes the notes or findings to keep from
 */
const ofTheInstall = <N extends UnitEntry>(notes: N[]) => notes.filter((n) => n.unit !== "persistent seats" && n.unit !== "kernel");

test("the git config stand-in answers as git does, over the shapes the identity tests write", () => {
  const directory = temporaryDirectory("git-config-stand-in-");
  const texts = [helperFile(["", "!/x/gh auth git-credential"]), helperFile([]), "[user]\n\tname = Dan Beck\n\temail = a@b\n", "", null];
  for (const [index, text] of texts.entries()) assertReadAsGit(join(directory, `config-${index}`), text);
});

/**
 * The stand-in's answers for a config file of `text` at `path` are git's.
 * @param path where the config file is written
 * @param text the file's text, or null for no file
 */
function assertReadAsGit(path: string, text: string | null): void {
  if (text !== null) writeFileSync(path, text);
  const readEach = () => ["credential.https://github.com.helper", "user.name", "user.email"].map((key) => defaultGitConfig(path, key));
  assert.deepEqual(answeringProgramsSync(gitConfigStandIn, readEach), readEach(), JSON.stringify(text));
}

test("#2332: END TO END -- `host:install` then `host:check --json` on a temp HOME: files match, notes are NOT findings", () => {
  inTemporaryDirectory(() => temporaryDirectory("host-e2e-2332-"), (home) => {
    const bin = join(home, "stub-bin");
    mkdirSync(bin);
    writeFileSync(join(bin, "systemctl"), '#!/bin/sh\ncase "$*" in *is-enabled*) echo enabled;; *is-active*) echo active;; *) echo LANG=C;; esac\n',
      { mode: 0o755 });
    writeFileSync(join(home, ".gitconfig"), helperFile(["", `!${home}/.local/bin/gh auth git-credential`])
      + "[user]\n\tname = Dan Beck\n");
    writeFileSync(join(home, ".zshenv"), 'export NODE_COMPILE_CACHE="${NODE_COMPILE_CACHE:-$HOME/.cache/node-compile-cache}"\n');
    const declared = JSON.parse(readFileSync(join(PROJECT_ROOT, ".agent-org/host.json"), "utf8"));
    const hostFile = join(home, "host.json");
    writeFileSync(hostFile, JSON.stringify({ ...declared, home, binDir: join(home, ".local/bin"),
      projects: [{ id: declared.primary, checkout: PROJECT_ROOT }],
      gh: { ...declared.gh, workers: join(home, "workers"), leads: join(home, "leads") } }));
    writeFileSync(join(bin, "zsh"), '#!/bin/sh\n[ "$1" = -c ] && exec /bin/sh -c "$2"\nexit 2\n', { mode: 0o755 });
    writeFileSync(join(bin, "claude"), "#!/bin/sh\nexit 0\n", { mode: 0o755 });
    const herdrCalls = join(bin, "herdr-calls");
    writeFileSync(join(bin, "herdr"), `#!/bin/sh\necho "$*" >> "${herdrCalls}"\nexit 1\n`, { mode: 0o755 });
    const environment = { PATH: `${home}/.opencode/bin:${bin}:${process.env.PATH}`, HOME: home, ATOMAUT_HOST: hostFile, ATOMAUT_UNDER_TEST: "1" };
    const entry = join(TOOL_ROOT, "src/commands/host-units-cli.ts");
    const run = (...commandArguments: string[]) => {
      const done = spawnSync(process.execPath, [entry, ...commandArguments], { encoding: "utf8", env: environment });
      assert.notEqual(done.stdout, "", `host-units.ts ${commandArguments.join(" ")} wrote nothing; stderr: ${done.stderr}`);
      return done;
    };
    const identityFindings = (out: string) => JSON.parse(out).findings
      .filter((f: UnitEntry) => f.unit.startsWith(home) && /\/(gh|workspaces\.txt|README\.md|\.gitconfig)$/.test(f.unit));
    const before = run("--json").stdout;
    assert.ok(identityFindings(before).length >= 3, "before the install: gh, the leads list and the README are all absent");
    const shadowNote = (out: string) => JSON.parse(out).notes.some((n: ProblemEntry) => /SEAT WRAPPER/.test(n.problem));
    assert.ok(shadowNote(before), "the control: with no wrapper installed, a pane's shell is told it resolves `claude` elsewhere");
    const skillDirectory = join(home, ".codex", "skills", "row-review");
    const skillFindings = (out: string) => JSON.parse(out).findings.filter((f: ProblemEntry) => f.problem.startsWith("row-review skill")).map((f: ProblemEntry) => f.problem);
    assert.deepEqual(skillFindings(before), ["row-review skill NOT INSTALLED"], "before the install: `host:check --json` reports the skill missing");
    run();
    assert.equal(existsSync(skillDirectory), false, "and neither `--json` nor a plain `host:check` placed it");
    const install = run("--install");
    assert.match(install.stdout, /installed .*\/\.local\/bin\/gh/);
    for (const name of ROW_REVIEW_SKILL_FILES) {
      assert.equal(readFileSync(join(skillDirectory, name), "utf8"), readFileSync(join(ROW_REVIEW_SKILL_SOURCE, name), "utf8"), `\`host:install\` placed ${name} of the skill, byte for byte`);
    }
    const after = JSON.parse(run("--json").stdout);
    assert.deepEqual(identityFindings(JSON.stringify(after)), [], "after the install every identity file matches");
    assert.deepEqual(skillFindings(JSON.stringify(after)), [], "and `host:check --json` reads the skill as current");
    assert.equal(shadowNote(JSON.stringify(after)), false, "after the install the pane's shell resolves `claude` to the wrapper, so there is no note");
    const detailOf = (out: string) => JSON.parse(out).notes.find((n: ProblemEntry) => /SEAT WRAPPER/.test(n.problem))?.detail ?? "";
    const goodZsh = readFileSync(join(bin, "zsh"), "utf8");
    writeFileSync(join(bin, "zsh"), "#!/bin/sh\nexit 127\n", { mode: 0o755 });
    assert.match(detailOf(run("--json").stdout), /could not be asked what `claude` resolves to/);
    writeFileSync(join(bin, "zsh"), goodZsh, { mode: 0o755 });
    assert.match(detailOf(before), /resolves `claude` to .*\/stub-bin\/claude/, "and the control read a real `claude` elsewhere, not a failure to ask");
    assert.match(readFileSync(herdrCalls, "utf8"), /workspace list/, "`host:check` asked the stand-in `herdr`, not the machine's");
    assert.equal(ofTheInstall(after.notes).length, 1, "the person's user.name is carried as a note, and the correct .zshenv adds none");
    rmSync(join(home, ".zshenv"));
    const without = JSON.parse(run("--json").stdout);
    assert.deepEqual(ofTheInstall<UnitProblemEntry>(without.notes).map((n: ProblemEntry) => n.problem).toSorted(compareCodeUnits),
      ["GLOBAL GIT IDENTITY IS A PERSON'S", "INTERACTIVE SHELLS GET NO COMPILE CACHE UNDER THE HOME"],
      "WIRING: `host:check --json` carries the compile-cache note when the account's .zshenv is gone");
    assert.ok(without.findings.every((f: UnitEntry) => !f.unit.endsWith(".zshenv")), "and never as a finding");
    assert.ok(after.findings.every((f: ProblemEntry) => !/GLOBAL GIT IDENTITY/.test(f.problem)),
      "and NEVER as a finding, because the gate wakes a session on findings");
    assert.equal(statSync(join(home, ".local/bin/gh")).mode & PERMISSION_BITS, RWX_R_X_R_X);
  });
});
