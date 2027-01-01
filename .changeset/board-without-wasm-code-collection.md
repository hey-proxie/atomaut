---
"atomaut": patch
---

The board's process turns V8's collection of WebAssembly code off, which can abort a process whose threads use WebAssembly (nodejs/node#66366).
