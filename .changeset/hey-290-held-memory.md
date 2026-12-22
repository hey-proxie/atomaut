---
"atomaut": patch
---

The board no longer counts page cache as memory a run needs. It learns what a run holds (anonymous memory, tmpfs, swap and kernel memory) from its own looks, not from the kernel's `memory.peak`, and expects the second largest of a run kind's last five, so one heavy run no longer sets the figure for all. A reviewer's scope alone no longer stops an idle board from starting one run, and on a calm host with memory to spare a held lease does not either. Learnt peaks start afresh in `held-memory-peaks.json`; until a kind is measured, a worker, round, talk or reviewer is taken to need an eighth of the host's memory, at most 9 GB and never less than before.
