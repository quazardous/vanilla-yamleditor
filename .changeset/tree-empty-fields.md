---
'@quazardous/vanilla-yamleditor': minor
---

Tree: an empty value can be found and filled. It keeps a useful width (10 characters at least, its placeholder's otherwise) and a dashed frame (`vye-blank`), with its help as placeholder: the first example, else `x-placeholder`, else the description, else the title. An added item or key gets the focus, on its first empty field (a required key to fill). A click on an entry's key or colon focuses its field. The add buttons are easier to read: no longer faded to 35 % in the tree (75 %), the accent mixed with the text colour, bolder, and a new `--vye-add-fg` variable to set it.
