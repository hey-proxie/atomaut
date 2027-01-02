---
"atomaut": patch
---

Each board writes its run scopes' CPU figures to its journal every 5 minutes, and a verifier run reads another host's figures with `ticket:journal`, so a check parked on `<host>-cgroup-files` needs no person (HEY-717).
