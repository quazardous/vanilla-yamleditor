---
'@quazardous/vanilla-yamleditor': minor
---

The view no longer changes by itself on a syntax error: while the text does not parse, the tree and the form show its last valid state, read only, under a banner with the error (`labels.syntaxErrorAt`) and a **Go to the error** button (`labels.goToError`) that shows the text there. Switching to the tree or the form with a broken text is permitted, in that state: `setMode` and `canSetMode` only refuse a mode not offered, and the tabs lose `aria-disabled`. The linked tree and form views do the same, the button with their new `onGoToError` option. Fixes, edits that broke the text: a value given to an empty key (`key:`) or item (`-`) was written without a space (`key:v`), or glued to a comment on its line; a mapping or a list added as a list item had its next lines indented too far.
