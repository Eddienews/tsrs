// Text that leaves the screen before it can be read. The page is walked through
// its timeline, and every written line is timed: from when it is in, until it
// fades, is covered or leaves the frame. A line needs about 1 second plus a
// quarter of a second per word. Lines the voice says are left out (the viewer
// hears them), and so are labels of one or two words, and anything inside
// data-read="skip" (the furniture of a drawn screen).
import { fold } from './words.mjs'

export const STEP = 0.1
export const timeToRead = (words) => 1 + 0.25 * words

const list = (text) => String(text).split(/\s+/).map(fold).filter(Boolean)

// Mostly said by the narration while the line is on screen (or close to it).
export function isSpoken(text, from, to, words) {
  const said = new Set(words.filter((w) => w.end >= from - 2 && w.t <= to + 0.5).map((w) => fold(w.w)))
  const all = list(text)
  return all.length > 0 && all.filter((w) => said.has(w)).length / all.length >= 0.6
}

// `seen`: [{ text, from, to }], the stretches each line was readable.
export function quickTexts(seen, words = []) {
  return seen
    .map((s) => ({ ...s, shown: s.to - s.from, needs: timeToRead(list(s.text).length) }))
    .filter((s) => list(s.text).length >= 3 && s.shown + STEP / 2 < s.needs && !isSpoken(s.text, s.from, s.to, words))
    .sort((a, b) => a.from - b.from)
}

export function describeQuick(q) {
  const m = Math.floor(q.from / 60)
  const at = `${m}:${String(Math.floor(q.from % 60)).padStart(2, '0')}`
  return `quick text at ${at} (${q.shown.toFixed(1)} s on screen, needs about ${q.needs.toFixed(1)} s): "${q.text}"`
}

// Runs in the page: the lines readable right now, as [id, text]. A line is the
// block that holds the text, whatever <span>s (one per word, for an animation)
// are in it; only the parts already on screen are in its text.
function readable() {
  const ids = (window.__reading ??= { map: new WeakMap(), n: 0 })
  const opacity = (e) => {
    let o = 1
    for (let x = e; x; x = x.parentElement) o *= Number(getComputedStyle(x).opacity)
    return o
  }
  const shown = (node, e) => {
    if (getComputedStyle(e).visibility !== 'visible' || opacity(e) < 0.6) return false
    const range = document.createRange()
    range.selectNodeContents(node)
    const r = range.getBoundingClientRect()
    if (!r.width || r.left < -2 || r.top < -2 || r.right > innerWidth + 2 || r.bottom > innerHeight + 2) return false
    // Covered when something else is on top at every point tried.
    return [0.1, 0.5, 0.9].some((k) => {
      const top = document.elementsFromPoint(r.left + r.width * k, r.top + r.height / 2).find((x) => opacity(x) >= 0.5)
      return !top || e.contains(top) || top.contains(e)
    })
  }
  // Words set apart by a margin, with no space between their tags.
  const apart = (a, b, block) =>
    a && a !== b && a !== block && b !== block && a.offsetParent === b.offsetParent &&
    (b.offsetTop >= a.offsetTop + a.offsetHeight / 2 || b.offsetLeft - a.offsetLeft - a.offsetWidth > parseFloat(getComputedStyle(b).fontSize) * 0.15)
  const lines = new Map()
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT)
  while (walker.nextNode()) {
    const node = walker.currentNode
    if (node.nodeType === 1 && node.tagName !== 'BR') continue
    const e = node.parentElement
    if (e.closest('script,style,[data-read="skip"]')) continue
    let block = e
    while (block !== document.body && /^(inline|contents)/.test(getComputedStyle(block).display)) block = block.parentElement
    if (!lines.has(block)) lines.set(block, { text: '', last: null })
    const line = lines.get(block)
    if (node.nodeType === 1 || !node.data.trim()) line.text += ' '
    else if (shown(node, e)) {
      line.text += (apart(line.last, e, block) ? ' ' : '') + node.data
      line.last = e
    }
  }
  const out = []
  for (const [block, line] of lines) {
    const text = line.text.replace(/\s+/g, ' ').trim()
    if (!text) continue
    if (!ids.map.has(block)) ids.map.set(block, ++ids.n)
    out.push([ids.map.get(block), text])
  }
  return out
}

// The words of `part`, in order, are all in `whole`.
function within(part, whole) {
  let i = 0
  for (const w of whole) if (w === part[i]) i++
  return i === part.length
}

// The stretches of every line, from what was readable at each step:
// [{ t, lines: [[id, text]] }]. A line that comes in word by word is one line:
// its time starts over with each word, less the time to read the words before it.
export function stretches(steps) {
  const open = new Map()
  const seen = []
  for (const { t, lines } of steps) {
    for (const [id, text] of lines) {
      const item = open.get(id)
      if (item?.text === text) {
        // Back after some of its words were away for longer than a blink.
        if (t - item.to > 0.5) (seen.push({ ...item }), (item.from = t))
        item.to = t + STEP
        continue
      }
      const now = list(text)
      const had = item ? list(item.text) : []
      if (item && t - item.to <= 0.5 && now.length > had.length && within(had, now)) {
        Object.assign(item, { text, from: Math.max(item.from, t - 0.25 * had.length), to: t + STEP })
        continue
      }
      // Leaving word by word: the line ended when its first word left.
      if (item && now.length < had.length && within(now, had)) continue
      if (item) seen.push(item)
      open.set(id, { text, from: t, to: t + STEP })
    }
    // A blink (two scenes crossing) does not end a line's time on screen.
    const here = new Set(lines.map(([id]) => id))
    for (const [id, item] of open) if (!here.has(id) && t - item.to > 0.5) (seen.push(item), open.delete(id))
  }
  return [...seen, ...open.values()]
}

// Walks an open page (NWLab booted) and returns the stretches of every line.
export async function readingTimes(tab, duration) {
  const steps = []
  for (let i = 0; i * STEP < duration; i++) {
    const t = i * STEP
    await tab.evaluate((s) => window.NWLab.seek(s), t)
    steps.push({ t, lines: await tab.evaluate(readable) })
  }
  return stretches(steps)
}
