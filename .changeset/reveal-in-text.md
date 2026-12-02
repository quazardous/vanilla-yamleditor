---
'@quazardous/vanilla-yamleditor': patch
---

Text view secrets: 👁 now writes the value in the text, editable, in place of the mask (it enters the document); hidden again unchanged, the text before comes back, edited it stays as a new value. A value typed then undone is hidden again: the host's echo of the typed text no longer becomes the "given" value (secrets are compared by value), and the host's text is no longer in the undo history, so Undo undoes the user's typing and the host hears it.
