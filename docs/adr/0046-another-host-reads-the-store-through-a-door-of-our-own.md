# Another host reads the store through a door of our own

VictoriaLogs and VictoriaMetrics ask for no sign-in and serve reading, writing and deleting on one port, so the tunnel ended at write-only ports and a shipping host could read nothing. Workers there now may read (HEY-592). We put a small program of our own at the store's end of the tunnel's metrics forward, on a Unix socket: it passes the figures on to Vector and answers three limited reads whose rows pass the secret patterns again. Log reads go back no further than the door's first install, because older lines may hold a saved secret that no pattern knows (HEY-591). It needs no new key, port or token.

## Considered options

- **A third forwarded port straight to the stores:** a wider key on the shipping host, and every deleting endpoint within reach.
- **A reverse proxy with an allow-list of paths:** keeps the deletes out, but cannot scrub an answer, and raw LogsQL can reshape a secret past any pattern.
- **The store host's board as the server:** its API is behind the person's key, which would have to be given to the other host.
- **The door on the log forward:** a fault in it would then stop log lines. On the metrics forward it costs some points of a graph.

## Consequences

Whatever can reach the shipping host's loopback can ask the door, so the door itself is the boundary: it alone decides what is read, how much, and what is hidden. A new kind of read is a change to its code, not a setting.

A search by `match` and a figures expression can ask about what is hidden, so their answers and the door's log lines for them must not depend on it (HEY-592, the decision of 2026-12-29). The door therefore says no hidden count for either, pages a search until it has its lines, and keeps series with a secret label out of what an expression reads. One difference remains and is accepted: the time an answer takes. A search passes each hidden line that fits before it reaches the older ones, so very many of them make it slow, up to the read's time running out.
