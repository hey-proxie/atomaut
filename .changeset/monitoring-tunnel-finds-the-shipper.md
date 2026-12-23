---
"atomaut": minor
---

The monitoring tunnel finds the shipping host again by its pinned host key when its address changes, and a host that sends no numbers for 10 minutes is an alert. The tunnel now has a key and SSH settings of its own: run the store install again, and on the shipper run `--role=shipper --tunnel-key="..."` and replace the key's `authorized_keys` line with the one it prints.
