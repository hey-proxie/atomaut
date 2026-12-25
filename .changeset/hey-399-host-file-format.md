---
"atomaut": patch
---

`host.json` has a format number, `formatVersion`. An update runs each change of the file's shape once, as a numbered migration, and keeps the old file beside it. The first one moves the old keys into `tickets.providers`; it waits while a run is on a version that cannot read them there.
