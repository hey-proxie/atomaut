---
"agent-org": patch
---

`agent-org doctor` now reports the herdr plugin copies a reinstall left on disk. From herdr 0.9.5 every `herdr plugin install` makes a folder of its own (300 MB to 1 GB), and herdr frees an old one only when its server next starts, so a reinstall loop left 18 of them, about 8 GB. The new `herdr plugin copies` row counts the ones herdr would free, by herdr's own rule, and from 3 copies or 1 GiB it warns and names the step that frees them: at a quiet moment, `agent-org stop herdr`, then `agent-org start herdr` (every pane restarts once). agent-org still deletes nothing and never restarts herdr for this, and `doctor --fix` runs nothing for the row.
