// Updates the live DOM to match a new HTML string with as few changes as possible, so elements
// (and the SVG animations inside them) survive the 300 ms redraws. Children are matched by tag and
// `key=` when they carry one, else by position and tag. Each <hd-svg sig=…> draws svgs[sig] in its
// own shadow root, and only redraws when its `sig` changes: an unchanged picture keeps animating.

const drawnSig = new WeakMap<Element, string>()

const keyOf = (node: Node): string | null =>
  node instanceof Element && node.hasAttribute('key') ? `${node.tagName}|${node.getAttribute('key')}` : null

const sameKind = (a: Node, b: Node): boolean =>
  a.nodeType === b.nodeType && (!(a instanceof Element) || (a.tagName === (b as Element).tagName && keyOf(a) === null))

function patchAttributes(live: Element, next: Element): void {
  for (const name of live.getAttributeNames()) if (!next.hasAttribute(name)) live.removeAttribute(name)
  for (const name of next.getAttributeNames()) {
    const value = next.getAttribute(name)!
    if (live.getAttribute(name) !== value) live.setAttribute(name, value)
  }
}

function patchNode(live: Node, next: Node): void {
  if (!(live instanceof Element)) {
    if (live.nodeValue !== next.nodeValue) live.nodeValue = next.nodeValue
    return
  }
  const nextEl = next as Element
  patchAttributes(live, nextEl)
  if (live.tagName === 'HD-SVG') return
  patchChildren(live, nextEl)
  // A <select> keeps the person's choice over a changed `selected` attribute: set it.
  if (live instanceof HTMLSelectElement) {
    const chosen = nextEl.querySelector('option[selected]')?.getAttribute('value')
    if (chosen != null && live.value !== chosen) live.value = chosen
  }
}

function patchChildren(live: Node, next: Node): void {
  const oldKids = Array.from(live.childNodes)
  const keyed = new Map<string, Node>()
  for (const kid of oldKids) {
    const key = keyOf(kid)
    if (key) keyed.set(key, kid)
  }
  const used = new Set<Node>()
  const nextKids = Array.from(next.childNodes)
  nextKids.forEach((nextKid, index) => {
    const key = keyOf(nextKid)
    const byPlace = oldKids[index]
    let match = key ? keyed.get(key) : byPlace && !used.has(byPlace) && sameKind(byPlace, nextKid) ? byPlace : undefined
    if (match && used.has(match)) match = undefined
    if (match) patchNode(match, nextKid)
    const placed = match ?? nextKid
    used.add(placed)
    const here = live.childNodes[index]
    if (here !== placed) live.insertBefore(placed, here ?? null)
  })
  for (const kid of oldKids) if (!used.has(kid)) kid.parentNode?.removeChild(kid)
}

const SHADOW_STYLE = '<style>:host{display:inline-block}svg{display:block;width:100%;height:100%}</style>'

function drawPictures(root: Element, svgs: ReadonlyMap<string, string>): void {
  for (const el of Array.from(root.querySelectorAll('hd-svg'))) {
    const sig = el.getAttribute('sig') ?? ''
    if (drawnSig.get(el) === sig) continue
    const shadow = el.shadowRoot ?? el.attachShadow({ mode: 'open' })
    shadow.innerHTML = SHADOW_STYLE + (svgs.get(sig) ?? '')
    drawnSig.set(el, sig)
  }
}

/** Makes `root`'s content match `html`, then draws any picture whose source changed. */
export function patchHtml(root: Element, html: string, svgs: ReadonlyMap<string, string>): void {
  const template = document.createElement('template')
  template.innerHTML = html
  patchChildren(root, template.content)
  drawPictures(root, svgs)
}
