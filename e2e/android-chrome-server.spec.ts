import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'

// The Android Chrome renderer speaks to a browser through its remote debugging
// and to the phone through adb. Here the browser is the tests' own Chromium and
// adb a stand-in that answers as a 1080x2340 phone and writes down what it is asked.

const dir = mkdtempSync(join(tmpdir(), 'tsrs-e2e-android-'))
const asked = join(dir, 'adb.log')
const adb = join(dir, 'adb.mjs')
writeFileSync(
  adb,
  `#!/usr/bin/env node
import { appendFileSync } from 'node:fs'
const args = process.argv.slice(2).join(' ')
appendFileSync(${JSON.stringify(asked)}, args + '\\n')
if (args === 'shell wm size') console.log('Physical size: 1080x2340')
if (args === 'shell wm density') console.log('Physical density: 450')
`,
)
chmodSync(adb, 0o755)
process.env.TSRS_ADB = adb

// The stand-in adb is a script the system runs by its first line.
test.skip(process.platform === 'win32', 'the stand-in adb needs a Unix shell')

test('chooses a screen that keeps Chrome in its phone layout', async () => {
  const { screenFor } = await import('../render/android-chrome.mjs')
  // 1080x2340 at 450 dpi: the smaller side stays under 600 dp (1687 px).
  expect(screenFor(1080, 2340, 450, 1920, 1080, undefined)).toBe('2120x1548')
  expect(screenFor(1080, 2340, 450, 1080, 1920, undefined)).toBe('1280x2388')
  // A frame that fits needs nothing.
  expect(screenFor(1080, 2340, 450, 1080, 1080, undefined)).toBeNull()
  // No such screen on a 720p phone, or for 4K: still no larger than the frame needs,
  // with more room for the bars of the tablet layout.
  expect(screenFor(720, 1600, 320, 1920, 1080, undefined)).toBe('2120x1640')
  expect(screenFor(1080, 2340, 450, 3840, 2160, undefined)).toBe('4040x2966')
  expect(screenFor(1080, 2340, 450, 1920, 1080, 'multiply')).toBe('2160x4680')
})

test('draws a frame of the size asked and puts the screen back', async ({ playwright, launchOptions, channel }, info) => {
  test.setTimeout(60_000)
  const port = 9460 + info.parallelIndex
  const chromium = await playwright.chromium.launch({
    ...launchOptions,
    ...(channel ? { channel } : {}),
    args: [...(launchOptions.args ?? []), `--remote-debugging-port=${port}`],
  })
  try {
    const { connectAndroidChrome } = await import('../render/android-chrome.mjs')
    const browser = await connectAndroidChrome(`http://127.0.0.1:${port}`)
    expect(browser.browserType().name()).toBe('android-chrome')
    const page = await browser.newPage({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 })
    await page.goto('data:text/html,' + encodeURIComponent('<body style="margin:0;background:#204"><p id="p">frame</p></body>'))
    expect(await page.evaluate('[innerWidth, innerHeight, document.getElementById("p").textContent]')).toEqual([1920, 1080, 'frame'])
    await page.waitForFunction('document.readyState === "complete"')
    const shot = await page.screenshot({ type: 'png' })
    // A PNG says its size in its first bytes.
    expect([shot.readUInt32BE(16), shot.readUInt32BE(20)]).toEqual([1920, 1080])
    await browser.close()
  } finally {
    await chromium.close()
  }
  const calls = readFileSync(asked, 'utf8').trim().split('\n')
  // The screen grew only for the frame, and went back; its density was left alone.
  expect(calls).toContain('shell wm size 2120x1548')
  expect(calls.indexOf('shell wm size reset')).toBeGreaterThan(calls.indexOf('shell wm size 2120x1548'))
  expect(calls.filter((c) => /^shell wm density \d/.test(c))).toEqual([])
})
