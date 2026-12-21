// Renders with the phone's own Chrome, for TSRS running on Android (Termux): a
// headless Chromium does not run there, but Android Chrome is already installed
// and can be driven through its remote debugging, reached with adb.
//
// render.mjs calls this from launchBrowser() when TSRS_ANDROID_CHROME is set:
//   TSRS_ANDROID_CHROME=http://127.0.0.1:9222   Chrome's remote debugging, after
//                                               adb forward tcp:9222 localabstract:chrome_devtools_remote
//   TSRS_ADB=adb                                the adb that reaches the phone
//   TSRS_ANDROID_PACKAGE=com.android.chrome     the browser to bring to the front
//   TSRS_ANDROID_LOG=<file>                     what the page measured, for a video that came out wrong
//
// It speaks the debugging protocol directly and gives back only the few methods
// render.mjs and whisper.mjs use from Playwright. Chrome must be on screen: it
// draws the frames in a tab of its own, which closes at the end.
//
// A frame cannot be larger than the screen, so while a render runs the screen's
// virtual size is enlarged (adb shell wm size) and put back afterwards.

import { spawnSync } from 'node:child_process'
import { appendFileSync } from 'node:fs'

const ADB = process.env.TSRS_ADB || 'adb'
const adb = (...args) => spawnSync(ADB, args, { encoding: 'utf8' })

let enlarged = 0
let dense = false
export function restoreScreen() {
  if (!enlarged) return
  enlarged = 0
  adb('shell', 'wm', 'size', 'reset')
  if (!dense) return
  dense = false
  adb('shell', 'wm', 'density', 'reset')
  // Chrome's toolbar stays small after that; one more change of density makes it draw again.
  if (process.env.TSRS_ANDROID_NUDGE !== 'off') nudgeScreen()
}
// One more change of density, there and back, makes Chrome lay its toolbar out again.
export function nudgeScreen() {
  const physical = Number(/Physical density: (\d+)/.exec(adb('shell', 'wm', 'density').stdout ?? '')?.[1])
  if (physical) adb('shell', `sleep 1.5; wm density ${physical - 1}; sleep 1; wm density reset`)
}
process.on('exit', restoreScreen)

// The virtual size the screen takes for a frame of width x height, on a phone whose
// screen is w x h at `density`; null when the frame fits the screen as it is.
//
// Chrome rebuilds its whole window (Activity.recreate) when the screen's smaller side
// crosses 600 dp, where it changes between its phone and its tablet layout, and every so
// often it comes out of that drawing nothing at all. So the screen is made only as large
// as the frame needs, plus room for Chrome's and Android's bars: for a 16:9 frame that is
// a wide, short screen, whose smaller side stays under 600 dp on most phones. It is also
// far fewer pixels than a multiple of the screen, which a phone short of memory needs.
// When that cannot be had the screen is multiplied (TSRS_ANDROID_SHAPE=multiply forces it).
export function screenFor(w, h, density, width, height, shape = process.env.TSRS_ANDROID_SHAPE) {
  const times = Math.max(Math.ceil(width / w), Math.ceil(height / (h * 0.8)))
  if (times <= 1) return null
  const even = (n) => Math.ceil(n / 2) * 2
  const [wide, tall] = [even(Math.max(w, width + 200)), even(Math.max(Math.min(w, h), height + Math.round(h * 0.2)))]
  if (shape === 'multiply' || !(density > 0)) return `${w * times}x${h * times}`
  if ((Math.min(wide, tall) * 160) / density < 600) return `${wide}x${tall}`
  // No screen keeps the phone layout (a 720p phone and a 1080p frame): Chrome will rebuild
  // its window whatever the size, so the screen is still made no larger than needed, with
  // room for the tab strip and the taskbar the tablet layout adds. A multiple of the screen
  // would be three times the pixels, and as much slower.
  const roomy = even(tall + Math.round((120 * density) / 160))
  return wide * roomy < w * times * h * times ? `${wide}x${roomy}` : `${w * times}x${h * times}`
}

// Makes the screen large enough for the frame. True when it was enlarged.
function fitScreen(width, height) {
  const size = /Physical size: (\d+)x(\d+)/.exec(adb('shell', 'wm', 'size').stdout ?? '')
  if (!size) throw new Error('adb does not reach the phone (adb shell wm size): the frames cannot be sized.')
  const density = Number(/Physical density: (\d+)/.exec(adb('shell', 'wm', 'density').stdout ?? '')?.[1]) || 0
  const screen = screenFor(Number(size[1]), Number(size[2]), density, width, height)
  if (screen && !enlarged) {
    adb('shell', 'wm', 'size', screen)
    if (process.env.TSRS_ANDROID_LOG) appendFileSync(process.env.TSRS_ANDROID_LOG, `${new Date().toISOString().slice(11, 19)} screen ${screen} for a ${width}x${height} frame\n`)
    // Chrome paints at the screen's density, then the picture is reduced to the frame.
    // TSRS_ANDROID_DENSITY=160 makes a point a pixel while the render runs, which takes
    // less memory and time, but rebuilds Chrome's window twice more: off unless asked for.
    const lower = process.env.TSRS_ANDROID_DENSITY
    if (lower && lower !== 'keep') {
      adb('shell', 'wm', 'density', lower)
      dense = true
    }
  }
  if (screen) enlarged++
  return !!screen
}

export async function connectAndroidChrome(base) {
  // Chrome draws only what is on screen: wake the phone and bring Chrome to the front.
  adb('shell', 'input', 'keyevent', '224')
  adb('shell', 'monkey', '-p', process.env.TSRS_ANDROID_PACKAGE || 'com.android.chrome', '-c', 'android.intent.category.LAUNCHER', '1')
  await new Promise((ok) => setTimeout(ok, 1500))
  let version
  try {
    version = await (await fetch(`${base}/json/version`, { signal: AbortSignal.timeout(5000) })).json()
  } catch {
    throw new Error(`Android Chrome does not answer at ${base}. Open Chrome, and check adb forward.`)
  }
  const ws = new WebSocket(version.webSocketDebuggerUrl.replace(/^ws:\/\/[^/]+/, base.replace(/^http/, 'ws')))
  await new Promise((ok, fail) => {
    ws.onopen = ok
    ws.onerror = () => fail(new Error(`Android Chrome refused the connection at ${base}.`))
  })
  let last = 0
  const waiting = new Map()
  const sessions = new Map()
  ws.onmessage = (message) => {
    const data = JSON.parse(message.data)
    if (data.id) {
      const call = waiting.get(data.id)
      waiting.delete(data.id)
      if (data.error) call?.fail(new Error(data.error.message))
      else call?.ok(data.result)
    } else sessions.get(data.sessionId)?.(data.method, data.params)
  }
  ws.onclose = () => {
    for (const call of waiting.values()) call.fail(new Error('Android Chrome closed the connection.'))
    waiting.clear()
  }
  const send = (method, params = {}, sessionId) =>
    new Promise((ok, fail) => {
      waiting.set(++last, { ok, fail })
      ws.send(JSON.stringify({ id: last, method, params, ...(sessionId ? { sessionId } : {}) }))
    })

  const tabs = []
  let resized = false

  // The TSRS tab that asked for the video waits for it on one connection. Android Chrome
  // freezes a tab 60 s after another one covers it, which cuts that connection: the video is
  // made and the page never hears of it. A tab that believes it has the focus is not frozen,
  // so the local tabs (TSRS) are told so while the render lasts.
  const awake = []
  const quick = (promise, ms = 3000) => Promise.race([promise, new Promise((ok) => setTimeout(ok, ms))]).catch(() => undefined)
  let tall = null
  // How tall a page is under Chrome's toolbar, in screen pixels, measured on a blank tab of
  // our own (the TSRS tab may be gone: Android often kills it for memory during a render).
  async function pageHeight() {
    const made = await quick(send('Target.createTarget', { url: 'about:blank' }))
    if (!made?.targetId) return undefined
    const attached = await quick(send('Target.attachToTarget', { targetId: made.targetId, flatten: true }))
    await new Promise((ok) => setTimeout(ok, 700))
    const value = attached?.sessionId
      ? (await quick(send('Runtime.evaluate', { expression: 'Math.round(innerHeight * devicePixelRatio)', returnByValue: true }, attached.sessionId)))?.result?.value
      : undefined
    await quick(send('Target.closeTarget', { targetId: made.targetId }))
    return value
  }
  async function keepAwake() {
    const { targetInfos = [] } = await send('Target.getTargets')
    for (const target of targetInfos) {
      if (target.type !== 'page' || !/^https?:\/\/(localhost|127\.0\.0\.1)[:/]/.test(target.url)) continue
      // A tab that does not answer (asleep, or busy) must not hold the video back.
      const attached = await quick(send('Target.attachToTarget', { targetId: target.targetId, flatten: true }))
      if (!attached?.sessionId) continue
      const { sessionId } = attached
      if (!(await quick(send('Emulation.setFocusEmulationEnabled', { enabled: true }, sessionId)))) continue
      awake.push(sessionId)
    }
  }
  await quick(keepAwake(), 10000)
  tall = await pageHeight()

  async function newPage({ viewport, deviceScaleFactor = 1 } = {}) {
    if (viewport && fitScreen(viewport.width, viewport.height)) {
      resized = true
      await new Promise((ok) => setTimeout(ok, 2500))
    }
    const { targetId } = await send('Target.createTarget', { url: 'about:blank' })
    const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true })
    tabs.push(targetId)
    const call = (method, params) => send(method, params, sessionId)
    const handlers = { pageerror: [], console: [] }
    let route = null
    let loaded = null
    let transparent = false
    sessions.set(sessionId, (method, params) => {
      if (method === 'Page.loadEventFired') loaded?.()
      else if (method === 'Runtime.exceptionThrown') {
        const details = params.exceptionDetails
        const message = details.exception?.description ?? details.text
        for (const handler of handlers.pageerror) handler({ message })
      } else if (method === 'Runtime.consoleAPICalled') {
        const text = params.args.map((a) => a.value ?? a.description ?? '').join(' ')
        for (const handler of handlers.console) handler({ type: () => params.type, text: () => text })
      } else if (method === 'Fetch.requestPaused') {
        const answer = (how, extra) => call(how, { requestId: params.requestId, ...extra }).catch(() => {})
        const paused = {
          request: () => ({ url: () => params.request.url }),
          continue: () => answer('Fetch.continueRequest'),
          abort: () => answer('Fetch.failRequest', { errorReason: 'BlockedByClient' }),
        }
        if (route) route(paused)
        else paused.continue()
      }
    })
    await call('Page.enable')
    await call('Runtime.enable')
    await call('Page.bringToFront').catch(() => {})
    async function evaluate(fn, arg) {
      const expression = typeof fn === 'string' ? fn : `(${fn})(${arg === undefined ? '' : JSON.stringify(arg)})`
      const { result, exceptionDetails } = await call('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
      if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text)
      return result.value
    }

    // Android's font size (Settings > Display) reaches Chrome as a page zoom, which would
    // enlarge and crop the frame: the page is made that much larger and the picture that much
    // smaller, so a CSS pixel is a pixel of the video again. The zoom is read from the page
    // itself, and read again at every frame, because Chrome may only settle it after loading.
    let zoom = 1
    const metrics = () =>
      call('Emulation.setDeviceMetricsOverride', {
        width: Math.round(viewport.width * zoom), height: Math.round(viewport.height * zoom),
        deviceScaleFactor: deviceScaleFactor / zoom, mobile: false,
      })
    const FRAME =
      'new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(() => ok([visualViewport.width, visualViewport.scale, document.documentElement.clientWidth, document.documentElement.clientHeight]))))'
    // Waits for the screen to show what was just changed, and checks that the page still
    // measures what the video does. Two things move it on a phone: the font-size zoom, and
    // Chrome shrinking the whole page (as a pinch would) when something in it is wider than
    // the frame. The shrink is undone, the zoom corrected and the size set again.
    async function settle() {
      for (let attempt = 0; ; attempt++) {
        // Two animation frames, so what was just changed is on the screen that is photographed.
        // Now and then the phone's Chrome stops drawing altogether once the screen is enlarged
        // (every tab, its own toolbar too). Waiting would leave the phone with a huge screen
        // and a video that never comes: the screen is put back and the video fails, saying why
        // (TSRS_ANDROID_DRAW_WAIT: how long to wait for a frame, in ms).
        const drawn = await Promise.race([evaluate(FRAME), new Promise((ok) => setTimeout(ok, Number(process.env.TSRS_ANDROID_DRAW_WAIT ?? 20000)))])
        if (!drawn) {
          if (process.env.TSRS_ANDROID_LOG) appendFileSync(process.env.TSRS_ANDROID_LOG, `${new Date().toISOString().slice(11, 19)} Chrome is not drawing: gave up\n`)
          await quick(send('Target.closeTarget', { targetId }))
          restoreScreen()
          resized = false
          throw new Error("The phone's Chrome stopped drawing. Close Chrome (recent apps > swipe it away), open it again and ask for the video once more.")
        }
        const [width, scale, w, h] = drawn
        if (!viewport || !(width > 0)) return
        const shrunk = Math.abs(scale - 1) > 0.001
        // TSRS_ANDROID_ZOOM=off: leaves Chrome's zoom alone (the frame is then cropped); for tests.
        const zoomed = !shrunk && process.env.TSRS_ANDROID_ZOOM !== 'off' && Math.abs(width - viewport.width) > 0.75
        const cut = !shrunk && process.env.TSRS_ANDROID_ZOOM !== 'off' && (Math.abs(w - viewport.width) > 1 || Math.abs(h - viewport.height) > 1)
        if (!shrunk && !zoomed && !cut) return
        await note(`page is off (try ${attempt + 1})`)
        if (attempt === 4) return
        if (shrunk) await call('Emulation.setPageScaleFactor', { pageScaleFactor: 1 }).catch(() => {})
        if (zoomed) zoom = Math.round(viewport.width * zoom) / width
        if (!shrunk) await metrics()
        if (!zoomed) await new Promise((ok) => setTimeout(ok, 200))
      }
    }

    // TSRS_ANDROID_LOG=<file>: what the page measures, at the start, every 100 frames and when it is off.
    let shots = 0
    async function note(when) {
      if (!process.env.TSRS_ANDROID_LOG) return
      const seen = await evaluate('`inner ${innerWidth}x${innerHeight} client ${document.documentElement.clientWidth}x${document.documentElement.clientHeight} visual ${visualViewport.width.toFixed(1)}x${visualViewport.height.toFixed(1)}@${visualViewport.scale.toFixed(3)} dpr ${devicePixelRatio.toFixed(4)} screen ${screen.width}x${screen.height}`').catch((e) => e.message)
      appendFileSync(process.env.TSRS_ANDROID_LOG, `${new Date().toISOString().slice(11, 19)} ${when} want ${viewport?.width}x${viewport?.height} zoom ${zoom.toFixed(4)} ${seen}\n`)
    }
    if (viewport) {
      await metrics()
      await settle()
      await note('blank')
    }

    return {
      on: (event, handler) => handlers[event]?.push(handler),
      async route(_pattern, handler) {
        route = handler
        await call('Fetch.enable', { patterns: [{ urlPattern: '*' }] })
      },
      async goto(url) {
        const done = new Promise((ok) => (loaded = ok))
        const { errorText } = await call('Page.navigate', { url })
        if (errorText) throw new Error(`${url}: ${errorText}`)
        await done
        await settle()
        await note('loaded ' + url.slice(0, 40))
      },
      evaluate,
      async waitForFunction(fn, arg, { timeout = 30_000 } = {}) {
        const until = Date.now() + timeout
        for (;;) {
          if (await evaluate(fn, arg ?? undefined)) return
          if (Date.now() > until) throw new Error(`Timeout ${timeout}ms exceeded.`)
          await new Promise((ok) => setTimeout(ok, 200))
        }
      },
      async screenshot({ type = 'png', quality, omitBackground = false } = {}) {
        if (omitBackground && !transparent) {
          await call('Emulation.setDefaultBackgroundColorOverride', { color: { r: 0, g: 0, b: 0, a: 0 } })
          transparent = true
        }
        await settle()
        if (shots++ % 100 === 0) await note('frame ' + (shots - 1))
        for (let attempt = 0; ; attempt++) {
          const { data } = await call('Page.captureScreenshot', { format: type, ...(type === 'jpeg' ? { quality } : {}) })
          const shot = Buffer.from(data, 'base64')
          // A PNG says its size in its first bytes: a picture of another size is taken again.
          const [w, h] = type === 'png' ? [shot.readUInt32BE(16), shot.readUInt32BE(20)] : [viewport?.width, viewport?.height]
          if (!viewport || (w === viewport.width && h === viewport.height) || attempt === 3) return shot
          await note(`picture came out ${w}x${h} (try ${attempt + 1})`)
          await metrics()
          await new Promise((ok) => setTimeout(ok, 300))
          await settle()
        }
      },
    }
  }

  return {
    browserType: () => ({ name: () => 'android-chrome' }),
    version: () => String(version.Browser).replace(/^.*\//, ''),
    newPage,
    async close() {
      for (const targetId of tabs) await send('Target.closeTarget', { targetId }).catch(() => {})
      if (resized) {
        const changed = dense
        restoreScreen()
        // Lowering the density sometimes leaves Chrome's toolbar at half its height (and the
        // page that much taller) once it is put back: checked on a blank tab, and nudged
        // again until the page is as tall as it was.
        for (let attempt = 0; changed && tall && attempt < 4; attempt++) {
          await new Promise((ok) => setTimeout(ok, 1500))
          const now = await pageHeight()
          if (process.env.TSRS_ANDROID_LOG) appendFileSync(process.env.TSRS_ANDROID_LOG, `${new Date().toISOString().slice(11, 19)} toolbar check: page ${now} px tall, was ${tall}\n`)
          if (!now || Math.abs(now - tall) <= 12) break
          nudgeScreen()
        }
      }
      for (const sessionId of awake) {
        await quick(send('Emulation.setFocusEmulationEnabled', { enabled: false }, sessionId))
        // A TSRS tab Android killed for memory shows "Aw, Snap!": load it again, so the
        // person comes back to TSRS and not to an error page.
        const alive = await quick(send('Runtime.evaluate', { expression: '1', returnByValue: true }, sessionId), 2000)
        if (!alive) await quick(send('Page.reload', {}, sessionId))
        await quick(send('Target.detachFromTarget', { sessionId }))
      }
      ws.close()
    },
  }
}
