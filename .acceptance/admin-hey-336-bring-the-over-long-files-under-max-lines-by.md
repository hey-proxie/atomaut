`src/gh-ledger.ts` and `src/install/doctor.ts` are split into one file per responsibility, in `src/gh-ledger/` and `src/install/doctor/`, with their tests. Both old paths stay as the commands only and export nothing. Behaviour does not change. `max-lines` goes from 197 to 193 and no rule's total rises; `docs/lint-burndown.md` lists the order of the rest.

Acceptance:
```bash
pnpm exec rstest run --config scripts/rstest/rstest.config.ts src/gh-ledger src/install/doctor src/packaging/git-spawn-classification.test.ts src/plugins/boundary.test.ts src/packaging/merge-guard-checks-rule.test.ts src/ticket-mode/settings.test.ts src/install/migrate-host.test.ts
node -e 'const fs = require("fs"); process.exit(["src/gh-ledger.ts", "src/install/doctor.ts"].some((f) => /^export/m.test(fs.readFileSync(f, "utf8"))) ? 1 : 0)'
git show "$(git merge-base origin/main HEAD)":eslint-suppressions.json | node -e '
const fs = require("fs");
const sum = (s) => { const t = {}; for (const rules of Object.values(s)) for (const [r, v] of Object.entries(rules)) t[r] = (t[r] ?? 0) + v.count; return t; };
const now = JSON.parse(fs.readFileSync("eslint-suppressions.json", "utf8"));
const before = sum(JSON.parse(fs.readFileSync(0, "utf8"))), after = sum(now);
const rose = Object.keys(after).filter((r) => after[r] > (before[r] ?? 0));
const long = Object.keys(now).filter((f) => /^src\/(gh-ledger|install\/doctor)[./]/.test(f) && now[f]["max-lines"]);
console.log("max-lines", before["max-lines"], "->", after["max-lines"]);
for (const r of rose) console.log("ROSE", r, before[r] ?? 0, "->", after[r]);
for (const f of long) console.log("STILL LONG", f);
process.exit(rose.length + long.length === 0 && after["max-lines"] === before["max-lines"] - 4 ? 0 : 1);'
```

Consumer-declaration: none -- no file a host or project declares changes; both commands keep their paths and arguments.
