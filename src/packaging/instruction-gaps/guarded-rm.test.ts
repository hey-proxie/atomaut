/** HEY-639: every `rm` that `AGENTS.md`, a skill or a generated brief tells a run to type is guarded. A command typed in a session is not seen here. */
import assert from "node:assert/strict";
import { globSync, readFileSync } from "node:fs";
import { test } from "node:test";

import { renderedBriefs } from "../../install/instruction-audit/rendered-briefs.ts";
import { unguardedRms } from "./unguarded-rm.ts";

const ROOT = new URL("../../../", import.meta.url);

/** `AGENTS.md` is named by its path, so that `check:changed` selects this test when it alone is edited. */
const instructionFiles = (): URL[] => [
  new URL("../../../AGENTS.md", import.meta.url),
  ...globSync("{src,plugins}/**/SKILL.md", { cwd: ROOT, exclude: (path) => path.endsWith("node_modules") }).map((path) => new URL(path, ROOT)),
];

test("HEY-639: no instruction file or generated brief gives an unguarded rm", () => {
  const files = instructionFiles().map((url) => ({ name: url.href.slice(ROOT.href.length), text: readFileSync(url, "utf8") }));
  assert.ok(files.length > 1, "AGENTS.md and the skills are read");
  const found = [...files, ...renderedBriefs()].flatMap(({ name, text }) => unguardedRms(text).map((command) => `${name}: ${command}`));
  assert.deepEqual(found, [], 'write the target as "${VAR:?}/x" or as a literal path');
});

test("HEY-639: an unguarded variable and a bare star are found, in a span and in a fenced block", () => {
  assert.deepEqual(unguardedRms("Clear it with `rm -rf $DIR/*`."), ["rm -rf $DIR/*"]);
  assert.deepEqual(unguardedRms('Then `cd "${DIR:?}" && rm -rf *`.'), ["rm -rf *"]);
  assert.deepEqual(unguardedRms("Run `rm ./*` there."), ["rm ./*"]);
  assert.deepEqual(unguardedRms('```bash\nls\n  rm -f "${log}"\nsudo rm "${A:?}/x" "$B"\n```'), ['rm -f "${log}"', 'rm "${A:?}/x" "$B"']);
});

test("HEY-639: an rm is found over a continued line, in a ~~~ fence, after -exec, by its full path and in a trap", () => {
  assert.deepEqual(unguardedRms("```\nrm -rf \\\n  $DIR/x\n```"), ["rm -rf    $DIR/x"]);
  assert.deepEqual(unguardedRms("~~~bash\nrm $A\n~~~"), ["rm $A"]);
  assert.deepEqual(unguardedRms("`find . -exec rm $B {} +` `/bin/rm $C` `trap 'rm $D' EXIT`"), ["rm $B {} +", "rm $C", "rm $D' EXIT"]);
});

test("HEY-639: a guarded target, a literal path, the forbidden example and a command that is not rm pass", () => {
  const passing = ['`rm -rf "${DIR:?}/x"`', "`rm -rf build/out`", "`rm /tmp/a/*.log`", "never `rm -rf $DIR/x`", "Never as `rm *`", "`git rm $FILE`", "`docker run --rm $IMAGE`", "an `rm` on a `$VAR`",
    '`rm -f "${a:?}"; echo $a`', "`rm -f a # removes $x`", '`grep "rm $x"`'];
  assert.deepEqual(passing.flatMap(unguardedRms), []);
});
