import plexBold from '@fontsource/ibm-plex-sans/files/ibm-plex-sans-latin-700-normal.woff2?inline'
import { t } from './i18n'
import { sourceName, type MediaTarget } from './media'
import { narrate, sceneTimes, type Word } from './narration'
import { fileUrl, saveFiles } from './projects'
import { creditLine, saveClip, searchStock, stockServices, type Orientation, type StockClip } from './stock'
import type { ChatProject, Settings } from './types'
import { findRenderer, jsonLines } from './videoRender'

// Short videos made in TSRS: the model writes the scenes (what is said and
// what is seen), TSRS narrates them with word times, finds a stock clip or
// has the image service draw a picture for each, and the local server cuts
// the clips (stills slowly zoomed) to the narration, mixes the music
// under the voice and draws captions word by word, the title and an end card
// on top (render/short.mjs). Or no pictures at all ('motion'): each scene is
// an animation TSRS draws from a headline, a figure and a few points, which
// needs no stock key and no image service. Everything lands in the project folder.

export type ShortFormat = '9:16' | '16:9' | '1:1'

export interface ShortScene {
  // What the narrator says in this scene.
  text: string
  // What should be seen, as a stock search in English.
  search: string
  // What the scene's AI image should show, when the scene gets one.
  image?: string
  // For an animated scene: a few words on screen, a big number or emoji, short points.
  headline?: string
  figure?: string
  points?: string[]
}

// Where each scene's picture comes from: stock clips, images made by the
// image service chosen in Settings → Media, or 'auto' (stock when there is a
// stock key, else images; an image also stands in when stock finds nothing).
// 'motion' draws every scene as an animation instead, as 'auto' does when
// there is neither a stock key nor an image service.
export type ShortVisuals = 'auto' | 'stock' | 'images' | 'motion'

export interface ShortPlan {
  title: string
  format: ShortFormat
  scenes: ShortScene[]
  // A line for the end card, such as "Siga @nwlab".
  cta?: string
  // 'generate' asks the music service; a path uses a file of the project; 'none' has none.
  music?: string
  // What the generated music should be like.
  musicStyle?: string
  visuals?: ShortVisuals
  // A look shared by every AI image of the video, so the scenes match.
  imageStyle?: string
}

export const SIZES: Record<ShortFormat, [number, number]> = { '9:16': [1080, 1920], '16:9': [1920, 1080], '1:1': [1080, 1080] }
const ORIENTATION: Record<ShortFormat, Orientation> = { '9:16': 'portrait', '16:9': 'landscape', '1:1': 'square' }
// The end card, after the narration.
export const TAIL = 2.5

export interface CaptionGroup {
  words: Word[]
  start: number
  end: number
}

// Words shown together: a few at a time, breaking after punctuation, so the
// captions read at the pace of the voice.
export function captionGroups(words: Word[], maxChars = 22, maxWords = 4): CaptionGroup[] {
  const groups: CaptionGroup[] = []
  let current: Word[] = []
  const flush = () => {
    if (!current.length) return
    groups.push({ words: current, start: current[0].start, end: current.at(-1)!.end })
    current = []
  }
  for (const word of words) {
    const length = current.reduce((n, w) => n + w.text.length + 1, 0) + word.text.length
    if (current.length && (current.length >= maxWords || length > maxChars)) flush()
    current.push(word)
    if (/[.!?;:,…]$/.test(word.text)) flush()
  }
  flush()
  // Each group stays until the next one starts, so the screen is never empty mid-sentence.
  groups.forEach((g, i) => {
    const next = groups[i + 1]
    if (next && next.start - g.end < 0.6) g.end = next.start
  })
  return groups
}

// An animated scene: when it shows and what it says.
export interface MotionScene {
  start: number
  end: number
  headline: string
  figure: string
  points: string[]
}

// The animated scenes of a plan, each over its stretch of the narration. A
// scene given nothing to show takes the title when it opens the video.
export function motionScenes(scenes: ShortScene[], times: { start: number; end: number }[], title: string): MotionScene[] {
  return scenes.map((scene, i) => {
    const points = (Array.isArray(scene.points) ? scene.points : []).map((p) => String(p).trim()).filter(Boolean).slice(0, 4)
    const figure = String(scene.figure ?? '').trim().slice(0, 12)
    const headline = String(scene.headline ?? '').trim() || (i === 0 && !figure && !points.length ? title : '')
    return { start: +times[i].start.toFixed(3), end: +times[i].end.toFixed(3), headline, figure, points }
  })
}

// Whether the scenes are animations: when asked, or when there is nothing else to show.
export function wantsMotion(visuals: ShortVisuals | undefined, hasStock: boolean, hasImages: boolean): boolean {
  if (visuals === 'motion') return true
  if (visuals === 'stock' || visuals === 'images') return false
  return !hasStock && !hasImages
}

const escapeHtml = (text: string) => text.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!)

// The overlay composition: captions, title, progress line and end card, on a
// transparent background, drawn over the clips by the renderer. With `motion`
// it is the whole picture: the animated scenes on a background of its own.
export function shortOverlay(
  plan: Pick<ShortPlan, 'title' | 'format' | 'cta'>,
  words: Word[],
  speech: number,
  fps = 30,
  motion?: MotionScene[],
): string {
  const [width, height] = SIZES[plan.format]
  const unit = Math.min(width, height) / 1080
  const duration = speech + TAIL
  const groups = captionGroups(words).map((g) => ({ s: +g.start.toFixed(3), e: +g.end.toFixed(3), w: g.words.map((w) => [w.text, +w.start.toFixed(3)]) }))
  const data = JSON.stringify({ groups, speech, duration, scenes: motion ?? [] }).replace(/</g, '\\u003c')
  const px = (n: number) => `${Math.round(n * unit)}px`
  // The animated scenes sit between the title and the captions; a wide or
  // square frame puts the figure beside the words.
  const [top, bottom] = plan.format === '9:16' ? [0.25, 0.62] : plan.format === '16:9' ? [0.27, 0.67] : [0.28, 0.62]
  const stage = !motion
    ? ''
    : `
#stage { position: absolute; inset: 0; overflow: hidden; background: linear-gradient(160deg, #101830 0%, #06080c 62%); }
.blob { position: absolute; left: 0; top: 0; width: ${px(1100)}; height: ${px(1100)}; border-radius: 50%; opacity: .5; will-change: transform; }
.scene { position: absolute; left: ${px(72)}; right: ${px(72)}; top: ${Math.round(height * top)}px; height: ${Math.round(height * (bottom - top))}px;
  display: flex; align-items: center; opacity: 0; }
.scene .in { width: 100%; display: flex; flex-direction: ${plan.format === '9:16' ? 'column' : 'row'}; align-items: ${plan.format === '9:16' ? 'flex-start' : 'center'}; gap: ${px(plan.format === '9:16' ? 36 : 64)}; transform-origin: 0 50%; }
.fig { font-size: ${px(200)}; font-weight: 700; line-height: 1; letter-spacing: ${px(-4)}; white-space: nowrap; transform-origin: 0 60%; }
.txt { min-width: 0; flex: 1; }
.head { color: #fbefdf; font-size: ${px(92)}; font-weight: 700; line-height: 1.08; letter-spacing: ${px(-1)}; overflow-wrap: anywhere; }
.head span { display: inline-block; margin-right: .26em; }
.pt { position: relative; color: #d9dee8; font-size: ${px(54)}; font-weight: 700; line-height: 1.2; margin-top: ${px(26)}; padding-left: ${px(40)}; overflow-wrap: anywhere; }
.pt i { position: absolute; left: 0; top: .14em; bottom: .14em; width: ${px(10)}; border-radius: ${px(5)}; }
#count { position: absolute; right: ${px(72)}; top: ${px(56)}; color: rgba(255,255,255,.55); font-size: ${px(34)}; font-weight: 700; letter-spacing: ${px(3)}; }`
  const motionScript = !motion
    ? ''
    : `
  const HUES = ['#ff6a13', '#3ec6ff', '#8be36b', '#ffd23e', '#c58bff']
  const back = (x) => 1 + 2.2 * Math.pow(x - 1, 3) + 1.2 * Math.pow(x - 1, 2)
  const stage = $('stage')
  const blobs = [0, 1, 2].map((k) => {
    const el = document.createElement('div')
    el.className = 'blob'
    stage.insertBefore(el, stage.firstChild)
    return el
  })
  const built = D.scenes.map((s, i) => {
    const hue = HUES[i % HUES.length]
    const el = document.createElement('div')
    el.className = 'scene'
    const inner = document.createElement('div')
    inner.className = 'in'
    el.appendChild(inner)
    let fig = null
    if (s.figure) {
      fig = document.createElement('div')
      fig.className = 'fig'
      fig.style.color = hue
      fig.textContent = s.figure
      inner.appendChild(fig)
    }
    const txt = document.createElement('div')
    txt.className = 'txt'
    inner.appendChild(txt)
    const head = document.createElement('div')
    head.className = 'head'
    const spans = s.headline.split(/\\s+/).filter(Boolean).map((word) => {
      const span = document.createElement('span')
      span.textContent = word
      head.appendChild(span)
      return span
    })
    if (spans.length) txt.appendChild(head)
    const points = s.points.map((text) => {
      const p = document.createElement('div')
      p.className = 'pt'
      const mark = document.createElement('i')
      mark.style.background = hue
      p.appendChild(mark)
      p.appendChild(document.createTextNode(text))
      txt.appendChild(p)
      return p
    })
    stage.appendChild(el)
    // A number counts up to its value: what is around it stays.
    const number = /^(\\D*?)(\\d+)([.,]\\d+)?(.*)$/.exec(s.figure)
    return { s, el, inner, fig, spans, points, hue, number, fit: 0 }
  })
  function scenes(t) {
    blobs.forEach((el, k) => {
      const at = D.scenes.findIndex((s) => t < s.end)
      const hue = HUES[((at < 0 ? D.scenes.length - 1 : at) + k * 2) % HUES.length]
      const x = (0.5 + 0.42 * Math.sin(t * (0.21 + 0.07 * k) + k * 2.1)) * ${width} - ${Math.round(550 * unit)}
      const y = (0.5 + 0.42 * Math.cos(t * (0.17 + 0.05 * k) + k * 1.3)) * ${height} - ${Math.round(550 * unit)}
      el.style.background = 'radial-gradient(circle, ' + hue + '55 0%, ' + hue + '00 66%)'
      el.style.transform = 'translate(' + x.toFixed(1) + 'px,' + y.toFixed(1) + 'px)'
    })
    let current = 0
    built.forEach((b, i) => {
      const local = t - b.s.start
      const length = b.s.end - b.s.start
      if (local >= 0) current = i
      const last = i === built.length - 1
      const show = clamp(local / 0.3) * (1 - clamp((t - (last ? D.speech : b.s.end - 0.25)) / 0.25))
      b.el.style.opacity = show
      if (show <= 0) return
      // Words too long for the room are made smaller, once the font is there.
      if (!b.fit && (!document.fonts || document.fonts.status === 'loaded')) {
        b.inner.style.transform = 'none'
        b.fit = Math.min(1, b.el.clientHeight / Math.max(1, b.inner.offsetHeight))
      }
      const rise = (1 - ease(clamp(local / 0.5))) * 46
      b.inner.style.transform = 'translateY(' + rise.toFixed(2) + 'px) scale(' + (b.fit || 1) + ')'
      if (b.fig) {
        const pop = clamp(local / 0.55)
        b.fig.style.transform = 'scale(' + (0.6 + 0.4 * back(pop)).toFixed(4) + ')'
        if (b.number) {
          const value = Math.round(Number(b.number[2]) * ease(clamp(local / Math.min(1.1, length * 0.5))))
          b.fig.textContent = b.number[1] + value + (b.number[3] || '') + b.number[4]
        }
      }
      b.spans.forEach((span, j) => {
        const p = ease(clamp((local - 0.12 - j * 0.07) / 0.35))
        span.style.opacity = p
        span.style.transform = 'translateY(' + ((1 - p) * 26).toFixed(2) + 'px)'
      })
      b.points.forEach((point, k) => {
        const at = Math.min(Math.max(0.3, length - 0.6), 0.7 + (k * Math.max(0, length - 1.3)) / b.points.length)
        const p = ease(clamp((local - at) / 0.35))
        point.style.opacity = p
        point.style.transform = 'translateX(' + ((p - 1) * 36).toFixed(2) + 'px)'
      })
    })
    $('count').textContent = built.length > 1 && t < D.speech ? String(current + 1).padStart(2, '0') + ' / ' + String(built.length).padStart(2, '0') : ''
  }`
  return `<!DOCTYPE html>
<html lang="pt-BR"><head>
<meta charset="UTF-8">
<meta name="nwlab:duration" content="${duration.toFixed(3)}">
<meta name="nwlab:size" content="${width}x${height}">
<meta name="nwlab:fps" content="${fps}">
<title>${escapeHtml(plan.title)}</title>
<style>
@font-face { font-family: Plex; font-weight: 700; src: url(${plexBold}) format('woff2'); }
html, body { margin: 0; width: ${width}px; height: ${height}px; overflow: hidden; background: ${motion ? '#06080c' : 'transparent'}; font-family: Plex, 'Helvetica Neue', Arial, sans-serif; }
#bar { position: absolute; left: 0; top: 0; height: ${px(8)}; background: #ff6a13; width: 0; }
#title { position: absolute; left: ${px(72)}; right: ${px(72)}; top: ${Math.round(height * 0.12)}px; color: #fff; font-size: ${px(56)}; font-weight: 700; line-height: 1.15;
  text-shadow: 0 ${px(3)} ${px(18)} rgba(0,0,0,.75); opacity: 0; }
#title::before { content: ''; display: block; width: ${px(96)}; height: ${px(8)}; background: #ff6a13; margin-bottom: ${px(22)}; border-radius: ${px(4)}; }
#caption { position: absolute; left: ${px(60)}; right: ${px(60)}; top: ${Math.round(height * (plan.format === '16:9' ? 0.7 : 0.64))}px; text-align: center; color: #fff;
  font-size: ${px(84)}; font-weight: 700; line-height: 1.12; letter-spacing: ${px(-1)};
  text-shadow: 0 0 ${px(4)} #000, 0 ${px(4)} ${px(22)} rgba(0,0,0,.85); }
#caption span { display: inline-block; margin: 0 ${px(14)}; transform-origin: 50% 70%; }
#caption span.on { color: #ff6a13; }
#end { position: absolute; inset: 0; background: #06080c; opacity: 0; display: flex; flex-direction: column; align-items: center; justify-content: center; text-align: center; padding: ${px(80)}; box-sizing: border-box; }
#end h1 { color: #fbefdf; font-size: ${px(88)}; line-height: 1.1; margin: 0; }
#end .rule { width: ${px(420)}; height: ${px(6)}; background: #ff6a13; margin: ${px(48)} 0; border-radius: ${px(3)}; }
#end p { color: #ff6a13; font-size: ${px(48)}; margin: 0; letter-spacing: ${px(2)}; }${stage}
</style></head><body>
${motion ? '<div id="stage"><div id="count"></div></div>\n' : ''}<div id="bar"></div>
<div id="title">${escapeHtml(plan.title)}</div>
<div id="caption"></div>
<div id="end"><h1>${escapeHtml(plan.title)}</h1><div class="rule"></div><p>${escapeHtml(plan.cta ?? '')}</p></div>
<script>
  const D = ${data}
  const $ = (id) => document.getElementById(id)
  const clamp = (v) => Math.min(1, Math.max(0, v))
  const ease = (x) => 1 - Math.pow(1 - x, 3)
  let shown = -1${motionScript}
  function render(t) {
${motion ? '    scenes(t)\n' : ''}    $('bar').style.width = (100 * clamp(t / D.speech)) + '%'
    const title = clamp(t / 0.35) * (1 - clamp((t - 2.2) / 0.4))
    $('title').style.opacity = title
    $('title').style.transform = 'translateY(' + (1 - ease(clamp(t / 0.5))) * 30 + 'px)'
    const at = D.groups.findIndex((g) => t >= g.s && t < g.e + 0.05)
    const caption = $('caption')
    if (at !== shown) {
      shown = at
      caption.innerHTML = ''
      if (at >= 0) for (const [text] of D.groups[at].w) {
        const span = document.createElement('span')
        span.textContent = text
        caption.appendChild(span)
      }
    }
    if (at >= 0) {
      const g = D.groups[at]
      const pop = ease(clamp((t - g.s) / 0.12))
      caption.style.transform = 'scale(' + (0.9 + 0.1 * pop) + ')'
      caption.style.opacity = t > D.speech ? 0 : 1
      ;[...caption.children].forEach((span, i) => {
        const start = g.w[i][1]
        const next = i + 1 < g.w.length ? g.w[i + 1][1] : g.e
        const on = t >= start && t < next
        span.className = on ? 'on' : ''
        span.style.transform = on ? 'scale(1.05)' : 'scale(1)'
      })
    }
    const end = ease(clamp((t - D.speech - 0.1) / 0.45))
    $('end').style.opacity = end
    $('end').style.transform = 'scale(' + (1.04 - 0.04 * end) + ')'
  }
  if (window.NWLab && NWLab.onSeek) NWLab.onSeek(render)
  window.nwlabSeek = render
  render(0)
</script>
</body></html>`
}

// A clip for each scene: one that lasts the scene when there is any, never the
// same clip twice, trying the scene's search and then the video's title.
export function chooseClip(found: StockClip[], seconds: number, used: Set<string>): StockClip | undefined {
  const fresh = found.filter((c) => !used.has(`${c.provider}-${c.id}`))
  return fresh.find((c) => c.duration >= seconds) ?? fresh[0]
}

// The image service asked for the video's shape when it takes a size, unless
// the user's own options for the model already set one: Runware, ComfyUI and
// sd-server take width and height (multiples of 64), OpenAI's GPT Image a size.
const STILL_SIZES: Record<ShortFormat, [number, number]> = { '9:16': [768, 1344], '16:9': [1344, 768], '1:1': [1024, 1024] }
const OPENAI_SIZES: Record<ShortFormat, string> = { '9:16': '1024x1536', '16:9': '1536x1024', '1:1': '1024x1024' }

export function stillTarget(target: MediaTarget, format: ShortFormat): MediaTarget {
  let options: Record<string, unknown> = {}
  try {
    const parsed = target.options.trim() ? JSON.parse(target.options) : {}
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) options = parsed
  } catch {
    return target
  }
  const [width, height] = STILL_SIZES[format]
  if (['runware', 'comfyui', 'sdcpp'].includes(target.source) && options.width == null && options.height == null) {
    options = { ...options, width, height }
  } else if (target.source === 'openai' && /^gpt-image/.test(target.model) && options.size == null) {
    options = { ...options, size: OPENAI_SIZES[format] }
  } else {
    return target
  }
  return { ...target, options: JSON.stringify(options) }
}

// Which scenes get an AI image: all of them, none, or (auto) none while there
// is a stock key and all when there is none.
export function wantsImages(visuals: ShortVisuals | undefined, hasStock: boolean, hasImages: boolean): boolean {
  if (!hasImages) return false
  if (visuals === 'images') return true
  if (visuals === 'stock') return false
  return !hasStock
}

export const imagePrompt = (scene: ShortScene, plan: Pick<ShortPlan, 'title' | 'imageStyle'>) =>
  [scene.image?.trim() || scene.search?.trim() || plan.title, plan.imageStyle?.trim(), 'no text, no letters, no watermark']
    .filter(Boolean)
    .join('. ')

const STILL_EXT: Record<string, string> = { 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/png': 'png' }

const slug = (text: string) =>
  text
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 50) || 'video-curto'

export interface ShortResult {
  file: string
  url: string
  seconds: number
  scenes: number
  credits: string[]
  timing: string
}

export async function makeShortVideo(job: {
  settings: Settings
  project: ChatProject
  plan: ShortPlan
  voice: MediaTarget
  musicTarget: MediaTarget | null
  // The image service of Settings → Media, for scenes drawn by AI.
  imageTarget?: MediaTarget | null
  signal?: AbortSignal
  onStep?: (text: string) => void
}): Promise<ShortResult> {
  const { settings, project, plan, signal } = job
  const step = job.onStep ?? (() => {})
  const scenes = plan.scenes.filter((s) => s.text?.trim())
  if (!scenes.length) throw new Error('The video needs at least one scene with narration.')
  const renderer = await findRenderer()
  if (!renderer) throw new Error('The short video is made by the TSRS server: open TSRS with npm run dev.')
  const stem = slug(plan.title)

  step('narração')
  const narration = await narrate(settings, job.voice, scenes.map((s) => s.text.trim()).join(' '), signal)
  const voiceFile = `midia/${stem}-narracao.mp3`
  await saveFiles(project.path, [{ name: voiceFile, content: narration.data, encoding: 'base64' }])
  const times = sceneTimes(scenes.map((s) => s.text), narration.words, narration.duration + TAIL)

  const imageTarget = job.imageTarget ? stillTarget(job.imageTarget, plan.format) : null
  const hasStock = stockServices(settings).length > 0
  const animated = wantsMotion(plan.visuals, hasStock, !!imageTarget)
  const allImages = !animated && wantsImages(plan.visuals, hasStock, !!imageTarget)
  if (!animated && !allImages && !hasStock) {
    throw new Error('No key for Pexels or Pixabay and no image service: add one in Settings → Media.')
  }
  // A scene drawn by the image service, saved in the project.
  const drawScene = async (i: number, scene: ShortScene) => {
    const { generateMedia } = await import('./mediaJobs')
    const made = await generateMedia({ settings, target: imageTarget!, kind: 'image', prompt: imagePrompt(scene, plan), signal })
    if (!made.data) throw new Error(`The image service made no image for scene ${i + 1}.`)
    const file = `midia/${stem}-cena-${i + 1}.${STILL_EXT[made.mime] ?? 'png'}`
    await saveFiles(project.path, [{ name: file, content: made.data, encoding: 'base64' }])
    const source = sourceName(imageTarget!.source, 'image')
    return { file, credit: `- \`${file}\`: ${t('imagem feita por IA com {model} ({source})', { model: imageTarget!.model, source })}` }
  }

  const used = new Set<string>()
  const clips: { file?: string; duration: number }[] = []
  const credits: string[] = []
  for (const [i, scene] of scenes.entries()) {
    const seconds = times[i].end - times[i].start
    if (animated) {
      // Nothing to fetch: the scene is drawn with the captions.
      clips.push({ duration: seconds })
      continue
    }
    step(`imagens ${i + 1}/${scenes.length}`)
    if (allImages) {
      const drawn = await drawScene(i, scene)
      clips.push({ file: drawn.file, duration: seconds })
      credits.push(drawn.credit)
      continue
    }
    let clip = chooseClip(await searchStock(settings, scene.search || plan.title, ORIENTATION[plan.format], 12, signal), seconds, used)
    if (!clip && scene.search) clip = chooseClip(await searchStock(settings, plan.title, ORIENTATION[plan.format], 12, signal), seconds, used)
    if (!clip) {
      // Stock had nothing for this scene: the image service draws it, when there is one.
      if (!imageTarget) throw new Error(`No stock clip found for scene ${i + 1} ("${scene.search}").`)
      const drawn = await drawScene(i, scene)
      clips.push({ file: drawn.file, duration: seconds })
      credits.push(drawn.credit)
      continue
    }
    used.add(`${clip.provider}-${clip.id}`)
    const file = await saveClip(project, clip, signal)
    clips.push({ file, duration: seconds })
    credits.push(creditLine(clip, file))
  }

  let music: string | null = null
  if (plan.music && plan.music !== 'none' && plan.music !== 'generate') music = plan.music
  else if (plan.music === 'generate' && job.musicTarget) {
    step('música')
    try {
      const length = Math.ceil((narration.duration + TAIL) * 1000)
      const { generateMedia } = await import('./mediaJobs')
      const made = await generateMedia({
        settings,
        // ElevenLabs makes music of the length asked.
        target: job.musicTarget.source === 'elevenlabs' ? { ...job.musicTarget, options: JSON.stringify({ music_length_ms: length }) } : job.musicTarget,
        kind: 'audio',
        prompt: `${plan.musicStyle || 'calm, modern instrumental background music'}, instrumental, no vocals, ${Math.ceil(narration.duration + TAIL)} seconds`,
        signal,
      })
      if (made.data) {
        music = `midia/${stem}-musica.mp3`
        await saveFiles(project.path, [{ name: music, content: made.data, encoding: 'base64' }])
      }
    } catch {
      // The video is made without music rather than not at all.
    }
  }

  step('montagem')
  const response = await fetch(`${renderer}/short`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      project: project.path,
      name: stem,
      html: shortOverlay(plan, narration.words, narration.duration, 30, animated ? motionScenes(scenes, times, plan.title) : undefined),
      format: plan.format,
      narration: voiceFile,
      ...(music ? { music } : {}),
      scenes: clips,
    }),
    signal,
  })
  if (!response.ok || !response.body) throw new Error((await response.text().catch(() => '')) || `HTTP ${response.status}`)
  let name = ''
  for await (const line of jsonLines(response.body)) {
    if (line.error) throw new Error(line.error)
    if (line.frames) step(`montagem ${Math.round((100 * line.frame) / line.frames)}%`)
    if (line.done) name = line.name
  }
  if (!name) throw new Error('The renderer stopped without a video.')
  const file = `videos/${name}`
  if (credits.length) {
    await saveFiles(project.path, [
      { name: 'CREDITOS.md', content: `\n## ${file}\n\n${credits.join('\n')}\n`, append: true },
    ])
  }
  return {
    file,
    url: fileUrl(project.path, file),
    seconds: Math.round((narration.duration + TAIL) * 10) / 10,
    scenes: scenes.length,
    credits,
    timing: narration.timing,
  }
}

