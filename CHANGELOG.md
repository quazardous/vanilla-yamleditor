# @quazardous/vanilla-yamleditor

## 0.17.0

### Minor Changes

- 617cd03: Tree and form: the new key field's suggestions (the properties still absent, `propertyNames.enum`) are the editor's own list instead of a native datalist, which Chrome only opened after typing. It opens on focus or click, filters as one types (names starting with the text, then those containing it, the match underlined), shows each name's label (`x-enumLabels`) beside it, and is driven with ↑ ↓ Enter Escape or the mouse. Enter with nothing chosen still adds the typed text.

## 0.16.0

### Minor Changes

- a0b0fa5: `propertyNames` in the schema (`enum`, `const`, `pattern`, `minLength`, `maxLength`): a key it does not allow is a schema error on that key (new message `schemaMessages.propertyName`). Its `enum` names the keys of a table: offered when adding a key, by the text view's completion and by the tree and form's new key field (a datalist), with `additionalProperties` as their value's schema. New helper `namedKeys`.

  The text view holds the syntax error of the line being typed when that line broke a text that parsed: no marker, underline nor count in the bar until the cursor leaves the line or 2 s pass without typing. `status()` and `onChange` stay exact. New text view option `onHold` and method `holdsErrors()`.

## 0.15.0

### Minor Changes

- 91fe678: Tree: the remove button (×) is visible at rest and sits next to its entry, right after the value (before its comment), no longer pushed to the far right and hidden until hover. A new option `removeButton: 'after' | 'before'` (editor prop, `mountTreeView` option, `setRemoveButton`) puts it before the key instead. A required entry's key says why it has no ×: new label `requiredEntry`. Its colour: `--vye-remove-fg`.

## 0.14.0

### Minor Changes

- 850d393: Tree: an empty value can be found and filled. It keeps a useful width (10 characters at least, its placeholder's otherwise) and a dashed frame (`vye-blank`), with its help as placeholder: the first example, else `x-placeholder`, else the description, else the title. An added item or key gets the focus, on its first empty field (a required key to fill). A click on an entry's key or colon focuses its field. The add buttons are easier to read: no longer faded to 35 % in the tree (75 %), the accent mixed with the text colour, bolder, and a new `--vye-add-fg` variable to set it.
- 2000526: The view no longer changes by itself on a syntax error: while the text does not parse, the tree and the form show its last valid state, read only, under a banner with the error (`labels.syntaxErrorAt`) and a **Go to the error** button (`labels.goToError`) that shows the text there. Switching to the tree or the form with a broken text is permitted, in that state: `setMode` and `canSetMode` only refuse a mode not offered, and the tabs lose `aria-disabled`. The linked tree and form views do the same, the button with their new `onGoToError` option. Fixes, edits that broke the text: a value given to an empty key (`key:`) or item (`-`) was written without a space (`key:v`), or glued to a comment on its line; a mapping or a list added as a list item had its next lines indented too far.

## 0.13.0

### Minor Changes

- 967e090: Dynamic suggestions: a field with `x-suggest: "<source>"` asks the new `suggest` prop, `(source, { path, prefix, document }) => Promise<values>`, on focus and after a pause in the typing; only the last answer counts, a failure goes to `onError`. Merged after the schema's list, each value once. The schema's list is `x-suggestions`, else `examples`: a field with `examples` and no `x-suggestions` now offers them (as qdadm's form does).
- 45bfa36: Completion in the text view, from the schema: Ctrl+Space (and while typing a key, after `key: `) offers the keys the object does not have yet (the required first, with title and help; a list item follows the variant its discriminator names) and the values a field allows (enum with its labels, the consts of a oneOf, booleans, `x-suggestions` else `examples`, then the `suggest` source). Enter or Tab inserts, with the lines a key needs. On by default with a schema; `completion: false` turns it off. Adds `@codemirror/autocomplete` to the dependencies.

## 0.12.0

### Minor Changes

- 8a98ec3: Decorations by path (`decorations` prop): the host's icons on entries, with a tooltip and a click, after the key in the tree and the form and in the text view's gutter on the key's line (it follows the key as the text changes). They never touch the text, the undo history or `onChange`; a missing path is skipped. `decorationElement` and the `YamlDecoration` type are exported.

## 0.11.3

### Patch Changes

- 5428f7e: Text view: 👁 reveals a secret whose value the host's text already holds (a host that masks nothing itself, like qdadm's YAML face): the mask no longer covers a revealed secret, and nothing is written when the value is already there (#5668).

## 0.11.2

### Patch Changes

- de65b96: Text view secrets: 👁 now writes the value in the text, editable, in place of the mask (it enters the document); hidden again unchanged, the text before comes back, edited it stays as a new value. A value typed then undone is hidden again: the host's echo of the typed text no longer becomes the "given" value (secrets are compared by value), and the host's text is no longer in the undo history, so Undo undoes the user's typing and the host hears it.

## 0.11.1

### Patch Changes

- fb08072: Text view: the revealed value is a block under its line that pushes the next lines down, no longer a bubble drawn over the next line (#5664).

## 0.11.0

### Minor Changes

- 61e3489: Text view: each secret's line has a marker in the gutter (🔒, `labels.secretText` as tooltip, for the host's rule). With `canReveal` and `revealSecret` it is 👁: a click shows the value in a read-only bubble under the line, never written into the text, until `revealTimeout`, Escape, a second click or an edit; `onReveal(path)` follows (#5660).

### Patch Changes

- e5f94a0: A revealed secret, however long, shows whole: it wraps on its line instead of being cut to the mask's width (#5659).

## 0.10.0

### Minor Changes

- 452041e: A set secret, in the form and the tree, reads as a value: 🔒 and its mask, « set », 👁 (with `canReveal`) and Replace, no longer a mask in an empty input's placeholder. Replace opens the empty masked input, with Cancel and « Will replace the current secret » once typed. New labels `secretSet`, `secretReplace`, `secretCancel`, `secretNew`, `secretWillReplace`.
- a83c25b: The text view hides a secret's value too: the host's value shows as a lock and its mask (`🔒 ••••••••`), a click selects it to type over it, a value typed since is shown underlined. New label `secretText`.

## 0.9.0

### Minor Changes

- 47a30a8: Secret fields. A string marked `format: 'password'` or `writeOnly: true` is, in the tree and form views, a masked input that starts empty: the value in place (or a server's marker) is never put in it, and left empty it changes nothing. A secret that holds a value shows a mask, so a set secret is told from an empty one; an empty one shows its help (`x-placeholder`, else `description`). `secretMask` picks it: a built-in one (`'full'`, the default, `••••••••`; `'api'`, `foo-••••••••`; `'none'`), a function `(value, path)`, or masks by path (`{ 'api.token': 'api', 'stores.*.password': 'full' }`). `secretMasks` and `resolveSecretMask` are exported.

  - Seeing a value in place, on the host's terms: `canReveal`, `revealSecret(path)`, `revealTimeout` (default 30 s), and `onReveal(path)` for a log. The value shows in that field only and never enters the document.
  - The diff masks secrets on both sides: `secretPaths`, and, when given, the secrets a `schema` marks (`createYamlDiff` props, `diffYaml(a, b, options)`). A changed secret shows as `•••••• (changed)`.
  - New in the main entry: `isSecret(schema)`, `secretPaths(schema, value)`, and `maskSecrets(original, modified, options)` for a host that draws its own diff (no diff code needed).

- 0623c62: `x-suggestions` on a text or number field: its values are offered while typing (a native datalist), in the form and the tree; the input stays free, unlike `enum`. `examples` is still only the placeholder.

  ```js
  channel: { type: 'string', examples: ['market.amazon'], 'x-suggestions': ['market.amazon', 'supplier.price', 'supplier.*'] }
  ```

### Patch Changes

- 82ca99c: Fix: replacing a block scalar (`key: |`) with a one-line value now keeps the line break after it; the next key was joined to the same line (`key: xb: 1`), which broke the YAML.

## 0.8.0

### Minor Changes

- d40d066: Advanced: linked views. `createYamlDocument` is the document with no UI (the text, its reading, its problems, the edits, `subscribe`); `mountTextView`, `mountTreeView` and `mountFormView` draw it in any element, each with its own `readOnly`, and every view of a document follows every change. While the text does not parse, the tree and form views say so. `createYamlEditor` is now made of these pieces, with the same API, and `editor.document` takes more views. See docs/linked-views.md.

## 0.7.0

### Minor Changes

- 87f5c74: Choose the views offered, and drive them from the host.

  - `modes`: the views offered, in the order of their buttons (`['text', 'form']`…); `setMode` refuses the others. The default view is picked among them (form with a schema, tree without, else the other structured one, else text).
  - `modeSwitch: false` hides the mode buttons and keeps the bar's status; with a single mode they are hidden anyway. `mainMenuBar: false` still hides the whole bar.
  - `getModes()` and `canSetMode(mode)`, for a host that draws its own buttons.
  - A text that stops parsing (an `update()` while in the tree or the form) now shows as text, even when `modes` does not offer it, and the editor goes back to an offered view once it parses again; before, the tree kept showing the previous document.

## 0.6.0

### Minor Changes

- d7c3c72: The diff has its own entry, `@quazardous/vanilla-yamleditor/diff`: the main entry (the editor, the model, the schema) no longer brings `@codemirror/merge` along, and a test keeps it so.

  - **Breaking**: import `createYamlDiff`, `defaultDiffLabels` and the `YamlDiff*` types from `@quazardous/vanilla-yamleditor/diff`, no longer from the root.
  - New in the main entry: `yamlChangedPaths(original, modified)`, the keys that changed between two YAML texts (null when one does not parse), with no diff code.
  - New in `…/diff`: `diffYaml(original, modified)`, the comparison without a view: `{ identical, added, removed, changes, chunks, paths }`.

## 0.5.1

### Patch Changes

- 872c948: A multi-line value (textarea): its key sits on the first line, not in the middle, in the tree and form modes.

## 0.5.0

### Minor Changes

- 24083bf: `createYamlDiff`: two YAML texts compared, side by side or unified (on `@codemirror/merge`), with the YAML colouring, the words that changed in a line, and long unchanged stretches folded. A bar gives the views, previous / next change, `+added −removed`, and the keys that changed (from the two parsed documents, so comments and layout do not count), each a click away. `summary()` returns them for a host's review message; `changedPaths(a, b)` is exported too.

## 0.4.0

### Minor Changes

- 5398715: Schema: labelled choices, variants, and more keywords.

  - Labelled choices: a `oneOf` / `anyOf` of `{ const, title }`, or an `enum` with a parallel `x-enumLabels`. The form shows the titles (through `translate`), the tree `value — title`.
  - Variants: `allOf` merged; `if` / `then` / `else`; a `oneOf` / `anyOf` of object schemas, picked by `discriminator.propertyName` (OpenAPI style) or by the first branch that matches. The discriminator becomes a select of the branches; switching it switches the fields. New entries start in the first branch with its required keys.
  - `readOnly` now also prevents removing and renaming the entry, and applies below it; `deprecated` strikes the key through and warns (`severity: 'warning'`); `examples[0]` is the input's placeholder.
  - `schemaAt(root, path, value?)` takes the document's value to pick the variants; new exports `choicesOf`, `effective`; new schema messages `oneOf`, `deprecated`.

## 0.3.0

### Minor Changes

- 3cce5bf: Warnings on valid YAML that is likely a typo: `port :: 8080` is the key `port :` ("did you mean `port:`?"), and a quoted key with spaces around it. They are `severity: 'warning'` problems in `status().problems`, underlined in yellow at the key in the text mode, shown under the entry in the tree and form modes, counted in the menu bar; they never block a mode. New prop `lint` (default `true`) to turn them off; new labels `warnings`, `colonKey`, `spacedKey`. `lintYaml(doc)` is exported.

## 0.2.1

### Patch Changes

- 938900f: An empty document (or one with only comments) no longer shows a `null` field in the tree and form modes: it shows `(empty)` with a key to add and an item to add, as its schema allows. Adding to a document that holds only comments keeps them. In the tree mode, the buttons that add a schema's properties name the keys (the title on hover).

## 0.2.0

### Minor Changes

- 83a6891: Three modes: `text`, a new technical `tree`, and `form`.

  - `tree` now shows the document as YAML-like nested lines: the real keys, `key: value` on one line, values coloured by type and edited in place, `{n}` / `[n]` on collections, comments as `# …` on their line, the remove button on hover.
  - The previous tree, a form with schema titles as labels and help under each field, is now the `form` mode.
  - Default mode: `form` with a schema, `tree` without (`text` while the text does not parse).

  Breaking for code that passes `mode: 'tree'` or `setMode('tree')` and expects the form: use `'form'`. Code that relies on the default with a schema keeps the form. New label: `labels.form`.
