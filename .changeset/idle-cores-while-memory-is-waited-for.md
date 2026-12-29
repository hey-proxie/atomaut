---
"atomaut": patch
---

A running command gets the host's free cores again while another ask waits for memory. Any ask that waited used to hold every command to the cores it had booked, so on a host short of memory a whole test run went on one core beside idle ones, and kept its suite slot four times as long.
