---
"atomaut": patch
---

`atomaut doctor` warns when a host that has a clone of atomaut lacks `jq` (HEY-238). The `test programs` row says `jq` is not on PATH, so the tests that run it skip there and only CI runs them, and gives the fix for the platform. It is a warning and never changes the exit code, `doctor --fix` leaves the install to a person, and a host with no atomaut clone gets no row.
