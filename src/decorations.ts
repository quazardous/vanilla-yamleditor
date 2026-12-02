/**
 * Decorations by path: the host's marks on entries (a pending change, a
 * warning from elsewhere…), an icon next to the key in the tree and the form,
 * in the gutter of the text view. They never touch the document.
 */
import type { YamlPath } from './model'

export type YamlDecorationSeverity = 'info' | 'warn' | 'danger' | 'success' | 'secondary'

export interface YamlDecoration {
  /** The entry it marks; one missing from the document is skipped. */
  path: YamlPath
  /** A CSS class for an icon font (`'pi pi-github'`), or a function that makes the element. */
  icon?: string | ((decoration: YamlDecoration) => HTMLElement)
  /** Shown without an icon (or after a class icon): a short text, such as `'●'` or `'PR'`. Default `'●'` without icon. */
  text?: string
  /** Its colour: the class `vye-deco-<severity>`. Default `'info'`. */
  severity?: YamlDecorationSeverity
  /** On hover (the `title`). */
  tooltip?: string
  /** A click on it; the click goes no further (no edit, no folding). */
  onClick?: (path: YamlPath) => void
}

/** The decoration's element: a button when it has onClick, else a span. */
export function decorationElement(decoration: YamlDecoration): HTMLElement {
  const { icon, text, severity = 'info', tooltip, onClick, path } = decoration
  const node = document.createElement(onClick ? 'button' : 'span')
  if (onClick) (node as HTMLButtonElement).type = 'button'
  node.className = `vye-deco vye-deco-${severity}`
  node.dataset.role = 'decoration'
  node.dataset.severity = severity
  if (tooltip) {
    node.title = tooltip
    node.setAttribute('aria-label', tooltip)
  }
  if (typeof icon === 'function') {
    try {
      node.appendChild(icon(decoration))
    } catch {
      node.textContent = text ?? '●'
    }
  } else if (icon) {
    const i = document.createElement('i')
    i.className = `vye-deco-icon ${icon}`
    i.setAttribute('aria-hidden', 'true')
    node.appendChild(i)
    if (text) node.appendChild(document.createTextNode(text))
  } else node.textContent = text ?? '●'
  if (onClick) {
    // Neither the editor (cursor, focus) nor the row (folding) hear it
    node.addEventListener('mousedown', (event) => {
      event.preventDefault()
      event.stopPropagation()
    })
    node.addEventListener('click', (event) => {
      event.preventDefault()
      event.stopPropagation()
      onClick(path)
    })
  }
  return node
}
