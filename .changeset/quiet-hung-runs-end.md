---
"agent-org": patch
---

A test run can no longer hold a suite slot for good. A run that has held one of the host's two slots for 60 minutes is ended, with everything it started: its stderr says so, and `node src/suite-slot-hold.ts report` lists it. Each test and hook of agent-org's own suite now fails after 5 minutes. (HEY-147)
