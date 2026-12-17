Refs HEY-62

Partial: finishes HEY-62 together with the sibling pull request in hey-proxie/plugin (its `scorecard.yml`).

`docs/scorecard.md` records the Scorecard triage: one row per failing check across the public repositories, classed `real` (with the New ticket request id that files it) or `by design` (with its reason).

Acceptance:

```bash
python3 -c 'import json, re, urllib.request; doc = open("docs/scorecard.md").read(); repos = "a11ign/a11ign a11ign/toolchain a11ign/control a11ign/lab a11ign/screenreader-worker a11ign/screenreader-fleet a11ign/documents a11ign/announcement-emulator a11ign/eslint-plugin-clean-code a11ign/a11ign.github.io a11ign/.github hey-proxie/atomaut".split(); fails = {c["name"] for r in repos for c in json.load(urllib.request.urlopen("https://api.securityscorecards.dev/projects/github.com/" + r))["checks"] if 0 <= c["score"] < 10}; rows = {l.split("|")[1].strip(): l.split("|") for l in doc.splitlines() if l.startswith("| ") and not l.startswith("| ---") and not l.startswith("| Check")}; missing = fails - set(rows); assert not missing, f"no row for {missing}"; bad = [n for n, p in rows.items() if not ((p[3].strip() == "real" and re.search(r"Request `w[a-z0-9]+`", p[5])) or (p[3].strip() == "by design" and len(p[5].strip()) > 20))]; assert not bad, f"rows without a request id or a reason: {bad}"; print("docs/scorecard.md: a row for each of", len(fails), "failing checks")'
```
