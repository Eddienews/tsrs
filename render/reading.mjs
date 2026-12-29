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

// Runs in the page: the lines readable right now, as [id, text].
function readable() {
  const ids = (window.__reading ??= { map: new WeakMap(), n: 0 })
  const opacity = (e) => {
    let o = 1
    for (let x = e; x; x = x.parentElement) o *= Number(getComputedStyle(x).opacity)
    return o
  }
  const out = []
  for (const e of document.body.querySelectorAll('*')) {
    if (e.closest('script,style,[data-read="skip"]')) continue
    // The block that holds the text, not each <br> or <span> in it.
    if (![...e.childNodes].some((n) => n.nodeType === 3 && n.data.trim())) continue
    const text = e.innerText?.replace(/\s+/g, ' ').trim()
    if (!text || getComputedStyle(e).visibility !== 'visible' || opacity(e) < 0.6) continue
    const range = document.createRange()
    range.selectNodeContents(e)
    const r = range.getBoundingClientRect()
    if (!r.width || r.left < -2 || r.top < -2 || r.right > innerWidth + 2 || r.bottom > innerHeight + 2) continue
    // Covered when something else is on top at every point tried.
    const clear = [0.1, 0.5, 0.9].some((k) => {
      const top = document.elementsFromPoint(r.left + r.width * k, r.top + r.height / 2).find((x) => opacity(x) >= 0.5)
      return !top || top === e || e.contains(top) || top.contains(e)
    })
    if (!clear) continue
    if (!ids.map.has(e)) ids.map.set(e, ++ids.n)
    out.push([ids.map.get(e), text])
  }
  return out
}

// Walks an open page (NWLab booted) and returns the stretches of every line.
export async function readingTimes(tab, duration) {
  const open = new Map()
  const seen = []
  for (let i = 0; i * STEP < duration; i++) {
    const t = i * STEP
    await tab.evaluate((s) => window.NWLab.seek(s), t)
    const now = new Map((await tab.evaluate(readable)).map(([id, text]) => [`${id}|${text}`, text]))
    // A blink (two scenes crossing) does not end a line's time on screen.
    for (const [key, item] of open) if (!now.has(key) && t - item.to > 0.5) (seen.push(item), open.delete(key))
    for (const [key, text] of now) {
      if (open.has(key)) open.get(key).to = t + STEP
      else open.set(key, { text, from: t, to: t + STEP })
    }
  }
  return [...seen, ...open.values()]
}
