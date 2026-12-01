---
'@quazardous/vanilla-yamleditor': minor
---

Text view: each secret's line has a marker in the gutter (🔒, `labels.secretText` as tooltip, for the host's rule). With `canReveal` and `revealSecret` it is 👁: a click shows the value in a read-only bubble under the line, never written into the text, until `revealTimeout`, Escape, a second click or an edit; `onReveal(path)` follows (#5660).
