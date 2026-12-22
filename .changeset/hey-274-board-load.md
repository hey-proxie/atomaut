---
"atomaut": minor
---

The board shows its own load and no longer holds work for pressure it causes itself. `GET /api/health` serves `load`: the bytes the board wrote and the longest its loop was held in each of the last five minutes, and its share of the host's disk writes and CPU. The sidebar and `board_status` show the last minute, and `board_status` shows the share beside the pressure. When the board is the main cause of a disk or CPU stall, starts go on, no run's command is stopped for it, and `needs_attention` lists `board-load`; it also lists it when the board writes over 60 MB a minute or its loop is held 2 s or more in two of the last five minutes.
