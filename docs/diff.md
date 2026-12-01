[README](../README.md) · [Editor](editor.md) · [Schema](schema.md) · [Diff](diff.md) · [Scripting](scripting.md) · [Theming](theming.md) · [Linked views](linked-views.md)

# Diff

The diff has its own entry, `@quazardous/vanilla-yamleditor/diff`, so that the editor does not bring `@codemirror/merge` along.

`createYamlDiff` compares two YAML texts, side by side or unified, with the YAML colouring: added and removed lines, the words that changed in a line, long unchanged stretches folded. Above it, the **keys that changed** (`filters.paris.min_stock`), from the two parsed documents: a comment or a layout change shows in the lines, not in the keys. A click on a key shows it. Read only; for a review before saving, or a conflict.

```js
import { createYamlDiff } from '@quazardous/vanilla-yamleditor/diff'

const diff = createYamlDiff({ target, props: { original: savedText, modified: editor.get() } })
diff.summary() // { identical, added, removed, changes, paths: [['filters', 'paris', 'min_stock']] }
```

| Prop | |
|---|---|
| `original`, `modified` | the two texts |
| `view` | `'split'` (default) or `'unified'` |
| `collapseUnchanged` | fold long unchanged stretches (default `true`) |
| `mainMenuBar` | the bar: views, previous / next change, summary, changed keys (default `true`) |
| `labels` | its texts, to translate |
| `secretPaths` | paths whose values are masked, `['api.token', ['db', 'password']]`, see below |
| `schema` | also mask the secrets this schema marks (`format: 'password'`, `writeOnly`); off unless given |
| `onChangeView` | `(view)` |

Methods: `update({ original?, modified? })`, `updateProps(props)`, `summary()`, `next()`, `previous()`, `revealPath(path)`, `destroy()`.

**Without the view**, for a host that renders its own diff:

```js
import { yamlChangedPaths } from '@quazardous/vanilla-yamleditor' // no diff code
yamlChangedPaths(savedText, editor.get()) // [['filters', 'paris', 'min_stock']], or null when a side does not parse

import { diffYaml } from '@quazardous/vanilla-yamleditor/diff'
diffYaml(savedText, editor.get()) // { identical, added, removed, changes, chunks: [{ fromA, toA, fromB, toB }], paths }
```

`changedPaths(a, b)`, in the main entry, does the same on two plain values.

## Secrets

Nothing is masked by default. With `secretPaths`, the values at those paths are replaced on both sides before the comparison: `••••••`, and `•••••• (changed)` in the text after when the value changed (`labels.secretHidden`, `labels.secretChanged`). Comments and layout stay. With `schema` as well, the secrets it marks are masked too. A changed secret still counts in `paths`, by its path only.

```js
createYamlDiff({ target, props: { original, modified, secretPaths: ['api.token'] } })
diffYaml(original, modified, { secretPaths: ['api.token'], schema }) // chunks are offsets in the masked texts
```

A host that draws its own diff masks the texts first, with no diff code:

```js
import { maskSecrets } from '@quazardous/vanilla-yamleditor'
const masked = maskSecrets(original, modified, { secretPaths: ['api.token'], schema }) // { original, modified }
```

A side that does not parse is masked line by line: every `key: …` whose key ends a secret path, with the lines under it.
