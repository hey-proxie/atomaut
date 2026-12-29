---
"atomaut": patch
---

Memory a service gave back is held from the runs only while its spike lasts, or once it has spiked twice within an hour, not for ten minutes after any spike. A wait for memory names the services it is held for, Grafana gets `atomaut_memory_services_bytes` by service, and a service whose `memory.stat` cannot be read gives no figure (HEY-553).
