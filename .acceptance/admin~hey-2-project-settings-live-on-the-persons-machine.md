HEY-2: a project's settings can be kept on the machine, apart from the repository they point into. The host file's `projects[].settings` names the folder that holds the project's `.agent-org/`; `projects[].checkout` keeps naming the repository. A path under `.agent-org/` is read in the settings folder, and every other relative path, git, worktrees, `beforeTick` and `primary:update` use the checkout. A host that names no `settings` reads everything from its checkout, as before.

The block runs typecheck and lint, runs the tests this change adds or edits against a copy of the fixture project, then a LIVE check against the real modules: the fixture project split into a settings folder and a checkout (as atomaut's is on ai-server), with a host file naming both. It prints what the tool resolved and fails unless the checkout and settings are the ones named, the declaration is read from the settings folder, the lane file `docs/lane-ownership.json` is read from the checkout, `primary:update` moves the checkout, and the role briefs are under the settings folder. On `main` the live check fails: the tool looks for `<checkout>/.agent-org/project.json`, and the checkout holds none.

Acceptance:
```bash
npm run typecheck && npm run lint || exit 1
P="$(mktemp -d)"; S="$(mktemp -d)"; C="$(mktemp -d)"; H="$(mktemp -d)"
trap 'rm -rf "${P:?}" "${S:?}" "${C:?}" "${H:?}"' EXIT
cp -r src/packaging/fixtures/project-tree/. "$P"; sed -i "s|@@PROJECT@@|$P|g" "$P/.agent-org/host.json"
git -C "$P" init -q && git -C "$P" add -A && git -C "$P" -c user.name=ci -c user.email=ci@localhost commit -q -m fixture || exit 1
AGENT_ORG_HOST="$P/.agent-org/host.json" node_modules/.bin/rstest run --config scripts/rstest/rstest.config.ts src/project-settings-apart.test.ts src/outside-reports.test.ts src/packaging/host-tool-install.test.ts src/project-config.test.ts || exit 1
cp -r src/packaging/fixtures/project-tree/. "$C"
mv "$C/.agent-org" "$S/.agent-org"; rm -f "$S/.agent-org/host.json"
git -C "$C" init -q && git -C "$C" add -A && git -C "$C" -c user.name=ci -c user.email=ci@localhost commit -q -m checkout || exit 1
node -e 'const [h,c,s]=process.argv.slice(1); const host=JSON.parse(require("fs").readFileSync("src/packaging/fixtures/project-tree/.agent-org/host.json","utf8")); host.projects=[{id:host.primary,checkout:c,settings:s}]; require("fs").writeFileSync(h,JSON.stringify(host))' "$H/host.json" "$C" "$S"
AGENT_ORG_HOST="$H/host.json" node --input-type=module -e '
  const config = await import("./src/project-config.ts");
  const { loadLanes } = await import("./src/lane-ownership.ts");
  const { PRIMARY_CHECKOUT } = await import("./src/update-primary.ts");
  const { roleBriefPath } = await import("./src/project-roles.ts");
  const [checkout, settings] = process.argv.slice(1);
  const facts = { checkout: config.HOME_CHECKOUT === checkout, settings: config.HOME_SETTINGS === settings, repo: config.homeProjectDeclaration().repo,
    lanes: loadLanes()?.lanes.length ?? null, primaryUpdateMoves: PRIMARY_CHECKOUT === checkout, roles: roleBriefPath("engineer.md").absolute.startsWith(settings) };
  console.log(JSON.stringify(facts));
  const want = { checkout: true, settings: true, repo: "a11ign/a11ign", lanes: facts.lanes, primaryUpdateMoves: true, roles: true };
  if (JSON.stringify(facts) !== JSON.stringify(want) || !(facts.lanes > 0)) process.exit(1);
' "$C" "$S"
```
