---
"atomaut": patch
---

The board's thread no longer waits for a busy drive in most of the places that held it for seconds: its state files are written off the thread (in the order asked), its `gh` calls are started on a thread of their own, the database is checkpointed on another, and the temp folders of ended runs are removed asynchronously. `ATOMAUT_LOOP_HOLDS=off` turns the watcher of holds off.
