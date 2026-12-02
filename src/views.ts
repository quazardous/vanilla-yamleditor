/**
 * Views of a YamlDocument, to mount in any element: the text, the tree and
 * the form. Each one subscribes to the document and edits it, so every view
 * of the same document stays in step (see docs/linked-views.md).
 */
import type { YamlDocument } from './document'
import { cssPath, locate, pathKey, rangeAt, scalarText, valueAt, type ParsedYaml, type YamlPath } from './model'
import { secretPaths } from './schema'
import { TextMode, type TextDecoration, type TextMarker, type TextReveal, type TextSecret } from './text-mode'
import { TreeMode, type TreeLabels, type TreeProblem, type TreeVariant } from './tree-mode'
import { resolveSecretMask, secretMasks } from './secrets'
import type { YamlDecoration } from './decorations'
import { yamlCompletion } from './completion'

/** The host's decorations on entries that exist, by path key (the root is no entry). */
function decorationsByPath(parsed: ParsedYaml, decorations: YamlDecoration[] | undefined): Map<string, YamlDecoration[]> {
  const out = new Map<string, YamlDecoration[]>()
  for (const decoration of decorations ?? []) {
    if (!decoration?.path?.length || !locate(parsed.doc, decoration.path)) continue
    const key = pathKey(decoration.path)
    out.set(key, [...(out.get(key) ?? []), decoration])
  }
  return out
}

export interface YamlViewLabels extends TreeLabels {
  /** The tree and the form, while the text does not parse. */
  unparsable: (syntaxErrors: number) => string
  /** The text view: the tooltip on a secret's value. */
  secretText: string
}

export const defaultViewLabels: YamlViewLabels = {
  addItem: 'Add item',
  addKey: 'Add',
  newKey: 'new key',
  remove: 'Remove',
  rename: 'Key name',
  empty: '(empty)',
  alias: 'An alias: edit it in the text view',
  count: (n) => (n === 1 ? '1 entry' : `${n} entries`),
  secretPlaceholder: 'Unchanged if left empty',
  secretShow: 'Show',
  secretHide: 'Hide',
  secretReveal: 'Show the current value',
  secretRevealFailed: 'The value could not be shown',
  secretSet: 'set',
  secretReplace: 'Replace',
  secretCancel: 'Cancel',
  secretNew: 'New value (unchanged if empty)',
  secretWillReplace: 'Will replace the current secret',
  secretText: 'A secret: left as is, it is kept; select it and type to replace it',
  unparsable: (n) => `The document does not parse (${n === 1 ? '1 syntax error' : `${n} syntax errors`}): fix it in the text`,
}

export interface YamlViewOptions {
  readOnly?: boolean
  labels?: Partial<YamlViewLabels>
  /**
   * Draw the view in its own frame (`.vye`: border, theme variables). Default
   * true; createYamlEditor mounts its views without one, inside its own.
   */
  frame?: boolean
}

export interface YamlView {
  /** The element the view drew in `target`. */
  readonly element: HTMLElement
  /** Show the entry at a path: its line in the text, its field in the tree or the form. */
  revealPath(path: YamlPath): void
  focus(): void
  setReadOnly(readOnly: boolean): void
  setLabels(labels: Partial<YamlViewLabels>): void
  /** Stop following the document and remove the view; the document and its other views stay. */
  destroy(): void
}

export interface YamlTextView extends YamlView {
  /** Put the cursor at an offset of the text and bring it into view. */
  reveal(offset: number): void
}

export interface YamlTreeView extends YamlView {
  /** tree or form: the same entries in two looks. */
  setVariant(variant: TreeVariant): void
  /** Hidden by its host: no drawing until shown again. Default true. */
  setActive(active: boolean): void
}

function frameFor(target: HTMLElement, options: YamlViewOptions, cls: string): { element: HTMLElement; host: HTMLElement } {
  const host = document.createElement('div')
  host.className = cls
  if (options.frame === false) {
    target.appendChild(host)
    return { element: host, host }
  }
  const element = document.createElement('div')
  element.className = 'vye vye-view'
  element.appendChild(host)
  target.appendChild(element)
  return { element, host }
}

/** The text view: CodeMirror on the document's text, its errors and problems marked at their place. */
export function mountTextView(doc: YamlDocument, target: HTMLElement, options: YamlViewOptions = {}): YamlTextView {
  const { element, host } = frameFor(target, options, 'vye-text')
  let view: YamlTextView
  const text = new TextMode({ parent: host, text: doc.get(), readOnly: !!options.readOnly, onChange: (next) => doc.input(next, view) })

  function markers() {
    const parsed = doc.parsed()
    const { problems } = doc.status()
    const lints = doc.lints()
    const out: TextMarker[] = parsed.errors.map((e) => ({ from: e.from, to: e.to, message: e.message, severity: 'error' }))
    if (!parsed.errors.length) {
      // A suspicious key: underline the key itself
      lints.forEach((lint, i) => out.push({ from: lint.from, to: lint.to, message: problems[i].message, severity: 'warning' }))
      for (const problem of problems.slice(lints.length)) {
        const range = rangeAt(parsed.doc, problem.path)
        out.push({ from: range?.from ?? 0, to: range?.to ?? 0, message: problem.message, severity: problem.severity ?? 'error' })
      }
    }
    text.setMarkers(out)
  }

  let labels: YamlViewLabels = { ...defaultViewLabels, ...options.labels }
  // The value the host gave for each secret, by path: a secret that still holds it is hidden,
  // a value typed since is shown (the user just typed it), marked. Compared by value, so the
  // host's echo of what was typed (a new text, same values) neither replaces it nor unmasks it.
  const given = new Map<string, string>()
  let last: ParsedYaml = doc.parsed()
  const json = (v: unknown) => JSON.stringify(v ?? null)
  /** Record what the host gives: a new document (set) replaces all; an update only the values it changed. */
  function takeGiven(kind: 'set' | 'update' | 'props') {
    const parsed = doc.parsed()
    const { schema } = doc.props()
    if (kind === 'set') given.clear()
    if (!schema || parsed.errors.length) return
    for (const path of secretPaths(schema, parsed.value)) {
      const key = pathKey(path)
      const now = json(valueAt(parsed.value, path))
      // props: a schema that came later; what is there now is the host's
      if (!given.has(key) || (kind === 'update' && (last.errors.length || json(valueAt(last.value, path)) !== now))) given.set(key, now)
    }
  }
  takeGiven('set')
  const source = (parsed: ParsedYaml, path: YamlPath): { from: number; to: number; text: string } | null => {
    const range = locate(parsed.doc, path)?.node?.range
    if (!range) return null
    let to = range[1]
    while (to > range[0] && /\s/.test(parsed.text[to - 1])) to--
    return { from: range[0], to, text: parsed.text.slice(range[0], to) }
  }

  // The gutter's 👁, on the host's terms (the same props as the tree); a new option only when one changed
  let reveal: { key: unknown[]; value: TextReveal | null } = { key: [], value: null }
  function revealOf(): TextReveal | null {
    const { canReveal, revealSecret, revealTimeout, onReveal } = doc.props()
    const key = [canReveal, revealSecret, revealTimeout, onReveal, labels]
    if (key.length === reveal.key.length && key.every((k, i) => k === reveal.key[i])) return reveal.value
    const value: TextReveal | null =
      canReveal && revealSecret
        ? { fetch: revealSecret, timeout: revealTimeout ?? 30000, onReveal, write: (v) => scalarText(v), label: labels.secretReveal, hideLabel: labels.secretHide, failedLabel: labels.secretRevealFailed }
        : null
    reveal = { key, value }
    return value
  }

  function secrets() {
    const parsed = doc.parsed()
    const { schema, secretMask } = doc.props()
    const out: TextSecret[] = []
    if (schema && !parsed.errors.length) {
      for (const path of secretPaths(schema, parsed.value)) {
        const value = valueAt(parsed.value, path)
        if (value === null || value === undefined || value === '') continue
        const here = source(parsed, path)
        if (!here) continue
        let mask: string | null
        try {
          mask = resolveSecretMask(secretMask, path)(value, path)
        } catch {
          mask = secretMasks.full(value)
        }
        const hidden = given.get(pathKey(path)) === json(value)
        out.push({ from: here.from, to: here.to, hidden, mask, title: labels.secretText, path })
      }
    }
    text.setReveal(revealOf())
    text.setSecrets(out)
  }

  /** The host's decorations, on their key's line; while the text does not parse, the last ones stay (they follow the text). */
  // Completion from the schema (on by default with a schema; the completion prop turns it off)
  let lastValue: unknown = doc.parsed().errors.length ? undefined : doc.parsed().value
  const completer = yamlCompletion({
    schema: () => doc.props().schema,
    value: () => lastValue,
    suggest: () => doc.props().suggest,
    onError: (error) => (doc.props().onError ?? console.warn)(error),
  })
  function completion() {
    const parsed = doc.parsed()
    if (!parsed.errors.length) lastValue = parsed.value
    const { schema, completion: on } = doc.props()
    text.setCompletion(schema && on !== false ? completer : null)
  }

  function decorations() {
    const parsed = doc.parsed()
    if (parsed.errors.length) return
    const out: TextDecoration[] = []
    for (const [, list] of decorationsByPath(parsed, doc.props().decorations)) {
      const range = rangeAt(parsed.doc, list[0].path)
      if (range) out.push({ from: range.from, decorations: list })
    }
    text.setDecorations(out)
  }

  const unsubscribe = doc.subscribe((change) => {
    if (change.kind === 'set' || change.kind === 'update' || change.kind === 'props') takeGiven(change.kind)
    last = doc.parsed()
    if (change.source !== view) text.setText(doc.get(), change.kind === 'set')
    markers()
    secrets()
    decorations()
    completion()
  })
  markers()
  secrets()
  decorations()
  completion()

  view = {
    element,
    reveal: (offset) => text.reveal(offset),
    revealPath(path) {
      const range = rangeAt(doc.parsed().doc, path)
      if (range) text.reveal(range.from)
    },
    focus: () => text.focus(),
    setReadOnly: (readOnly) => text.setReadOnly(readOnly),
    setLabels(next) {
      labels = { ...defaultViewLabels, ...next }
      secrets()
    },
    destroy() {
      unsubscribe()
      text.destroy()
      element.remove()
    },
  }
  return view
}

/** The tree or the form: the document's entries, edited through patches; a message while the text does not parse. */
export function mountTreeView(doc: YamlDocument, target: HTMLElement, options: YamlViewOptions & { variant?: TreeVariant } = {}): YamlTreeView {
  const { element, host } = frameFor(target, options, 'vye-tree-host')
  const tree = new TreeMode(host)
  const unparsable = document.createElement('div')
  unparsable.className = 'vye-unparsable'
  unparsable.setAttribute('role', 'status')
  host.appendChild(unparsable)
  let variant: TreeVariant = options.variant ?? 'tree'
  let readOnly = !!options.readOnly
  let labels: YamlViewLabels = { ...defaultViewLabels, ...options.labels }
  let active = true
  let view: YamlTreeView

  function render() {
    if (!active) return
    const parsed = doc.parsed()
    unparsable.hidden = !parsed.errors.length
    tree.root.hidden = parsed.errors.length > 0
    if (parsed.errors.length) {
      unparsable.textContent = labels.unparsable(parsed.errors.length)
      return
    }
    // A problem on a missing entry shows on its deepest existing parent, naming what is missing
    const byPath = new Map<string, TreeProblem[]>()
    for (const problem of doc.status().problems) {
      let depth = problem.path.length
      while (depth > 0 && !locate(parsed.doc, problem.path.slice(0, depth))) depth--
      const key = pathKey(problem.path.slice(0, depth))
      const missing = problem.path.slice(depth)
      const message = missing.length ? `${pathKey(missing)}: ${problem.message}` : problem.message
      byPath.set(key, [...(byPath.get(key) ?? []), { message, severity: problem.severity ?? 'error' }])
    }
    const { schema, translate, canReveal, revealSecret, revealTimeout, onReveal, secretMask, decorations, suggest, onError } = doc.props()
    tree.render({
      variant,
      parsed,
      schema,
      problems: byPath,
      readOnly,
      labels,
      translate: translate ?? ((s) => s),
      edit: (change) => void doc.edit(change, view),
      secretMask: (value, path) => {
        // The mask for this path (the host's, a built-in one, else the dots); one that fails shows the dots
        try {
          return resolveSecretMask(secretMask, path)(value, path)
        } catch {
          return secretMasks.full(value)
        }
      },
      reveal: canReveal && revealSecret ? { fetch: revealSecret, timeout: revealTimeout ?? 30000, onReveal } : undefined,
      decorations: decorationsByPath(parsed, decorations),
      suggest: suggest ? (source, path, prefix) => suggest(source, { path, prefix, document: doc.parsed().value }) : undefined,
      onError,
    })
  }

  const unsubscribe = doc.subscribe(render)
  render()

  view = {
    element,
    revealPath(path) {
      const row = host.querySelector<HTMLElement>(`[data-path="${cssPath(pathKey(path))}"]`)
      row?.scrollIntoView({ block: 'nearest' })
      row?.querySelector<HTMLElement>('input, select, textarea, button')?.focus()
    },
    focus: () => host.querySelector<HTMLElement>('input, select, textarea, button')?.focus(),
    setReadOnly(next) {
      readOnly = next
      render()
    },
    setLabels(next) {
      labels = { ...defaultViewLabels, ...next }
      render()
    },
    setVariant(next) {
      if (next === variant) return
      variant = next
      render()
    },
    setActive(next) {
      if (next === active) return
      active = next
      render()
    },
    destroy() {
      unsubscribe()
      tree.destroy()
      element.remove()
    },
  }
  return view
}

/** The form view: mountTreeView in its form look (labels, help, framed inputs). */
export function mountFormView(doc: YamlDocument, target: HTMLElement, options: YamlViewOptions = {}): YamlTreeView {
  return mountTreeView(doc, target, { ...options, variant: 'form' })
}
