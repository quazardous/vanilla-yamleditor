/**
 * Views of a YamlDocument, to mount in any element: the text, the tree and
 * the form. Each one subscribes to the document and edits it, so every view
 * of the same document stays in step (see docs/linked-views.md).
 */
import type { YamlDocument } from './document'
import { cssPath, locate, pathKey, rangeAt, scalarText, valueAt, type ParsedYaml, type YamlPath, type YamlSyntaxError } from './model'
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
  /** The tree and the form, while the text does not parse (they show its last valid state, read only). */
  unparsable: (syntaxErrors: number) => string
  /** The first syntax error, after `unparsable`. */
  syntaxErrorAt: (line: number, message: string) => string
  /** The button that shows the error in the text (`onGoToError`). */
  goToError: string
  /** The text view: the tooltip on a secret's value. */
  secretText: string
}

export const defaultViewLabels: YamlViewLabels = {
  addItem: 'Add item',
  addKey: 'Add',
  newKey: 'new key',
  remove: 'Remove',
  requiredEntry: 'Required: cannot be removed',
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
  unparsable: (n) => `The text does not parse (${n === 1 ? '1 syntax error' : `${n} syntax errors`}): its last valid state, read only`,
  syntaxErrorAt: (line, message) => `Line ${line}: ${message}`,
  goToError: 'Go to the error',
}

export interface YamlViewOptions {
  readOnly?: boolean
  labels?: Partial<YamlViewLabels>
  /**
   * Draw the view in its own frame (`.vye`: border, theme variables). Default
   * true; createYamlEditor mounts its views without one, inside its own.
   */
  frame?: boolean
  /**
   * The tree and the form, while the text does not parse: a button in their
   * banner calls it with the first error (show it in a text view). No button without it.
   */
  onGoToError?: (error: YamlSyntaxError) => void
  /**
   * The text view: its syntax errors are held while the user types on a line
   * that broke a text that parsed (until the cursor leaves the line, or 2 s
   * without typing); called when that starts and ends.
   */
  onHold?: (held: boolean) => void
  /** The tree: the remove button (×) right after the entry's value (`'after'`, default) or before its key (`'before'`). */
  removeButton?: 'after' | 'before'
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
  /** Its syntax errors are held for now: the user is typing the line that broke the text (see onHold). */
  holdsErrors(): boolean
}

/** How long a syntax error on the line being typed waits after the last keystroke. */
export const TYPING_HOLD_MS = 2000

export interface YamlTreeView extends YamlView {
  /** tree or form: the same entries in two looks. */
  setVariant(variant: TreeVariant): void
  /** Hidden by its host: no drawing until shown again. Default true. */
  setActive(active: boolean): void
  /** Where the tree puts the remove button (see YamlViewOptions.removeButton). */
  setRemoveButton(place: 'after' | 'before'): void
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
  const text = new TextMode({ parent: host, text: doc.get(), readOnly: !!options.readOnly, onChange: (next) => doc.input(next, view), onSelection: () => typing && text.cursorLine() !== typing.line && endTyping() })

  // The line being typed: a text that parsed, broken by that line, shows no error
  // until the cursor leaves the line or the typing pauses (a key not yet finished)
  let typing: { line: number; ok: boolean } | null = null
  let held = false
  let holdTimer: ReturnType<typeof setTimeout> | undefined
  function endTyping() {
    clearTimeout(holdTimer)
    if (!typing) return
    typing = null
    markers()
  }

  function markers() {
    const parsed = doc.parsed()
    const hold = !!typing?.ok && parsed.errors.length > 0
    if (hold !== held) {
      held = hold
      options.onHold?.(held)
    }
    if (held) return text.setMarkers([])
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
    if (change.kind === 'input' && change.source === view) {
      // Typed here: a new line starts a new hold, only if the text parsed before
      const line = text.cursorLine()
      if (!typing || typing.line !== line) typing = { line, ok: !last.errors.length }
      clearTimeout(holdTimer)
      holdTimer = setTimeout(endTyping, TYPING_HOLD_MS)
    } else if (change.kind !== 'props') {
      clearTimeout(holdTimer)
      typing = null
    }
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
    holdsErrors: () => held,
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
      clearTimeout(holdTimer)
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
  // While the text does not parse: a banner (the error, a button to it) above the last valid state, read only
  const unparsable = document.createElement('div')
  unparsable.className = 'vye-unparsable'
  unparsable.setAttribute('role', 'status')
  const unparsableText = document.createElement('span')
  unparsableText.className = 'vye-unparsable-text'
  const goTo = document.createElement('button')
  goTo.type = 'button'
  goTo.className = 'vye-goto-error'
  goTo.addEventListener('click', () => {
    const error = doc.parsed().errors[0]
    if (error) options.onGoToError?.(error)
  })
  unparsable.append(unparsableText, goTo)
  host.insertBefore(unparsable, host.firstChild)
  let variant: TreeVariant = options.variant ?? 'tree'
  let readOnly = !!options.readOnly
  let labels: YamlViewLabels = { ...defaultViewLabels, ...options.labels }
  let active = true
  let removeButton = options.removeButton ?? 'after'
  let view: YamlTreeView
  /** The last text that parsed, and whether the tree now draws it (stale). */
  let lastValid: ParsedYaml | null = doc.parsed().errors.length ? null : doc.parsed()
  let drawnStale: { parsed: ParsedYaml; variant: TreeVariant; labels: YamlViewLabels } | null = null

  function render() {
    // The last valid state is kept even while hidden: a switch to the tree with a broken text shows it
    const current = doc.parsed()
    const broken = current.errors.length > 0
    if (!broken) lastValid = current
    if (!active) return
    unparsable.hidden = !broken
    host.classList.toggle('vye-stale', broken)
    if (broken) {
      const first = current.errors[0]
      unparsableText.textContent = `${labels.unparsable(current.errors.length)}. ${labels.syntaxErrorAt(first.line, first.message)}`
      goTo.textContent = labels.goToError
      goTo.hidden = !options.onGoToError
      tree.root.hidden = !lastValid
      // The last valid state, drawn once while the text stays broken
      if (!lastValid || (drawnStale && drawnStale.parsed === lastValid && drawnStale.variant === variant && drawnStale.labels === labels)) return
      drawnStale = { parsed: lastValid, variant, labels }
    } else {
      drawnStale = null
      tree.root.hidden = false
    }
    const parsed = lastValid!
    // A problem on a missing entry shows on its deepest existing parent, naming what is missing
    const byPath = new Map<string, TreeProblem[]>()
    for (const problem of broken ? [] : doc.status().problems) {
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
      readOnly: readOnly || broken,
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
      suggest: suggest ? (source, path, prefix) => suggest(source, { path, prefix, document: parsed.value }) : undefined,
      onError,
      removeButton,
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
    setRemoveButton(next) {
      if (next === removeButton) return
      removeButton = next
      drawnStale = null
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
