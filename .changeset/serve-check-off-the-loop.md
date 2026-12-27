---
"atomaut": patch
---

The board's check of its Tailscale serves runs in a child of Node, so its `systemctl` and `tailscale` calls no longer hold the board's loop.
