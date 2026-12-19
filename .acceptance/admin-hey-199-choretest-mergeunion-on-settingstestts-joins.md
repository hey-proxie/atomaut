The root `.gitattributes` (A11-451) gave `src/ticket-mode/settings.test.ts` and `src/ticket-mode/config-schema.test.ts` git's `merge=union` driver. Two branches that each append a multi-line `test(...)` block at the end of `settings.test.ts` merged locally with no conflict and lost the first block's closing `});`. This change deletes `.gitattributes`, so both files merge with git's default driver and the same merge reports a conflict, as GitHub does.

Acceptance:
```bash
# 1. no .gitattributes, and neither file has a merge attribute
test ! -e .gitattributes
test "$(git check-attr merge -- src/ticket-mode/settings.test.ts | sed 's/.*: //')" = unspecified
test "$(git check-attr merge -- src/ticket-mode/config-schema.test.ts | sed 's/.*: //')" = unspecified

# 2. two scratch branches each append a different multi-line test block at the end of settings.test.ts;
#    merging one into the other must conflict (non-zero exit, conflict markers in the file).
ROOT=$PWD
merge_demo() { # $1 = revision to branch from; prints the merge's exit code and whether markers are present
  T=$(mktemp -d) && git clone -q "$ROOT" "${T:?}/r" && cd "${T:?}/r" && git checkout -q -b a "$1" && git checkout -q -b b "$1" || return 9
  for n in a b; do
    git checkout -q $n
    printf '\ntest("appended %s", () => {\n  assert.equal(1, 1);\n});\n' $n >> src/ticket-mode/settings.test.ts
    git commit -qam "add $n"
  done
  git merge -q --no-edit a >/dev/null 2>&1; r=$?
  m=no; grep -qE '^(<<<<<<<|>>>>>>>)' src/ticket-mode/settings.test.ts && m=yes
  cd "$ROOT"; rm -rf "${T:?}"
  echo "$r $m"
}
test "$(merge_demo HEAD)" = "1 yes" && echo "this head: the two appended blocks conflict"

# 3. the check can fail: on the parent commit (with the attribute) the same demo merges cleanly (exit 0, no markers)
test "$(merge_demo HEAD~1)" = "0 no" && echo "parent: union merged the same blocks with no conflict"
```
