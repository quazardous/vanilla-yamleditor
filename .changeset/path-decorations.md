---
'@quazardous/vanilla-yamleditor': minor
---

Decorations by path (`decorations` prop): the host's icons on entries, with a tooltip and a click, after the key in the tree and the form and in the text view's gutter on the key's line (it follows the key as the text changes). They never touch the text, the undo history or `onChange`; a missing path is skipped. `decorationElement` and the `YamlDecoration` type are exported.
