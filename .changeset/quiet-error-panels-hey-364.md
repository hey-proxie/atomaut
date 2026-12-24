---
"atomaut": patch
---

The error panels, alerts and `atomaut errors` no longer count lines that need nobody: a run's own programs, a board that works as meant, one lost Telegram poll, a terminal failure that recovers. The metrics and log stores keep an idle connection longer than Vector does, which ends its hourly retries. Run the monitoring installer again on each host for the new rules (HEY-364).
