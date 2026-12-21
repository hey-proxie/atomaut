---
"atomaut": patch
---

`atomaut herdr:restart-check` asks the host's exposure which serves to expect (HEY-243). A host that serves on loopback only (`ai-server`) has no `tailscale` run and the report says that no serve is expected, not that `:9443` and `:9444` are missing; a host that serves is reported on the ports its exposure names, and one whose exposure cannot be read says why. The serve line is still a report and never decides the exit code.
