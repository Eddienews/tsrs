import { describe, expect, it } from 'vitest'
import type { Word } from './narration'
import { narrator, shortToolSet } from './shortTool'
import { TAIL, captionGroups, chooseClip, imagePrompt, motionScenes, shortOverlay, stillTarget, wantsImages, wantsMotion } from './shortVideo'
import type { StockClip } from './stock'
import type { Settings } from './types'

const words = (text: string, step = 0.4): Word[] => text.split(' ').map((w, i) => ({ text: w, start: i * step, end: i * step + step - 0.05 }))

describe('short video captions', () => {
  it('shows a few words at a time, breaking after punctuation', () => {
    const groups = captionGroups(words('O TSRS chegou. Todos os modelos numa tela só, com as suas chaves'))
    expect(groups.map((g) => g.words.map((w) => w.text).join(' '))).toEqual([
      'O TSRS chegou.',
      'Todos os modelos numa',
      'tela só,',
      'com as suas chaves',
    ])
    // A group stays until the next starts, so there is no flicker between them.
    expect(groups[0].end).toBe(groups[1].start)
    expect(captionGroups([])).toEqual([])
  })

  it('writes an overlay composition with the narration and the end card', () => {
    const html = shortOverlay({ title: 'Café & <código>', format: '9:16', cta: 'Siga @nwlab' }, words('Oi pessoal'), 2)
    expect(html).toContain(`<meta name="nwlab:duration" content="${(2 + TAIL).toFixed(3)}">`)
    expect(html).toContain('<meta name="nwlab:size" content="1080x1920">')
    expect(html).toContain('Café &amp; &lt;código&gt;')
    expect(html).toContain('Siga @nwlab')
    expect(html).toContain('background: transparent')
    expect(html).toContain('"groups":[{"s":0,"e":0.75')
    expect(html).toMatch(/src: url\(data:font\/woff2;base64,/)
    expect(shortOverlay({ title: 'x', format: '16:9' }, [], 1)).toContain('content="1920x1080"')
  })
})

describe('short video parts', () => {
  const clip = (id: string, duration: number) => ({ provider: 'pexels', id, duration }) as StockClip

  it('picks a clip that lasts the scene, never the same twice', () => {
    const used = new Set(['pexels-1'])
    expect(chooseClip([clip('1', 9), clip('2', 2), clip('3', 6)], 5, used)?.id).toBe('3')
    expect(chooseClip([clip('2', 2)], 5, used)?.id).toBe('2')
    expect(chooseClip([clip('1', 9)], 5, used)).toBeUndefined()
  })

  it('narrates with the reading voice, or the audio service when it speaks', () => {
    const settings = { readAloud: { source: 'browser', model: '', options: '' }, mediaKeys: {} } as unknown as Settings
    const eleven = { source: 'elevenlabs', model: 'voz', options: '' }
    expect(narrator(settings, false, eleven)).toEqual(eleven)
    expect(narrator(settings, false, { ...eleven, model: 'music' })).toBeNull()
    expect(narrator(settings, false, null)).toBeNull()
    // No voice: no tool.
    expect(shortToolSet({ settings, project: () => undefined, voice: null, musicTarget: null, onStep: () => {}, onDone: () => {} })).toBeNull()
    // A voice alone is enough: the scenes can be animations.
    expect(shortToolSet({ settings, project: () => undefined, voice: eleven, musicTarget: null, onStep: () => {}, onDone: () => {} })).not.toBeNull()
    // No stock key but an image service: the scenes are drawn, so the tool is offered.
    const runware = { source: 'runware', model: 'runware:101@1', options: '' }
    expect(shortToolSet({ settings, project: () => undefined, voice: eleven, musicTarget: null, imageTarget: runware, onStep: () => {}, onDone: () => {} })).not.toBeNull()
  })
})

describe('short video AI images', () => {
  it('asks the image service for the shape of the video, unless the options set a size', () => {
    const runware = { source: 'runware', model: 'runware:101@1', options: '' }
    expect(JSON.parse(stillTarget(runware, '9:16').options)).toEqual({ width: 768, height: 1344 })
    expect(JSON.parse(stillTarget({ ...runware, options: '{"steps":4}' }, '16:9').options)).toEqual({ steps: 4, width: 1344, height: 768 })
    // The user's own size wins.
    expect(stillTarget({ ...runware, options: '{"width":512,"height":512}' }, '9:16').options).toBe('{"width":512,"height":512}')
    expect(JSON.parse(stillTarget({ source: 'openai', model: 'gpt-image-1', options: '' }, '9:16').options)).toEqual({ size: '1024x1536' })
    // A service without a size option is asked as it is.
    const gemini = { source: 'gemini', model: 'imagen', options: '' }
    expect(stillTarget(gemini, '9:16')).toBe(gemini)
  })

  it('draws every scene when asked or when there is no stock key, never without an image service', () => {
    expect(wantsImages('images', true, true)).toBe(true)
    expect(wantsImages('stock', false, true)).toBe(false)
    expect(wantsImages('auto', true, true)).toBe(false)
    expect(wantsImages('auto', false, true)).toBe(true)
    expect(wantsImages(undefined, false, true)).toBe(true)
    expect(wantsImages('images', true, false)).toBe(false)
  })

  it('describes the picture with the scene and the shared look, asking for no text in it', () => {
    const plan = { title: 'Morning coffee', imageStyle: 'warm film photo' }
    expect(imagePrompt({ text: 'Bom dia', search: 'coffee cup', image: 'a steaming cup on a wooden table' }, plan)).toBe(
      'a steaming cup on a wooden table. warm film photo. no text, no letters, no watermark',
    )
    expect(imagePrompt({ text: 'Bom dia', search: 'coffee cup' }, { title: 'Coffee' })).toBe('coffee cup. no text, no letters, no watermark')
  })
})

describe('short video animated scenes', () => {
  it('animates when asked, or when there is neither stock nor an image service', () => {
    expect(wantsMotion('motion', true, true)).toBe(true)
    expect(wantsMotion('auto', false, false)).toBe(true)
    expect(wantsMotion(undefined, false, false)).toBe(true)
    expect(wantsMotion('auto', true, false)).toBe(false)
    expect(wantsMotion('auto', false, true)).toBe(false)
    expect(wantsMotion('images', false, false)).toBe(false)
    expect(wantsMotion('stock', false, false)).toBe(false)
  })

  it('lays each scene over its stretch of the narration', () => {
    const times = [{ start: 0, end: 2.5 }, { start: 2.5, end: 6 }, { start: 6, end: 9.25 }]
    const scenes = motionScenes(
      [
        { text: 'a', search: '' },
        { text: 'b', search: '', headline: ' Três passos ', figure: '70%', points: ['um', ' ', 'dois', 'três', 'quatro', 'cinco'] },
        { text: 'c', search: '' },
      ],
      times,
      'O café',
    )
    // The opening scene shows the title when it was given nothing; later ones stay bare.
    expect(scenes[0]).toEqual({ start: 0, end: 2.5, headline: 'O café', figure: '', points: [] })
    expect(scenes[1]).toEqual({ start: 2.5, end: 6, headline: 'Três passos', figure: '70%', points: ['um', 'dois', 'três', 'quatro'] })
    expect(scenes[2].headline).toBe('')
  })

  it('draws the scenes in the composition, on a background of its own', () => {
    const scenes = [{ start: 0, end: 2, headline: 'Do grão <à> xícara', figure: '3x', points: ['Torra'] }]
    const html = shortOverlay({ title: 'Café', format: '16:9' }, words('Oi pessoal'), 2, 30, scenes)
    expect(html).not.toContain('background: transparent')
    expect(html).toContain('<div id="stage">')
    expect(html).toContain('"scenes":[{"start":0,"end":2,"headline":"Do grão \\u003cà> xícara","figure":"3x","points":["Torra"]}]')
    expect(html).toContain('scenes(t)')
    // Without scenes it stays an overlay.
    const overlay = shortOverlay({ title: 'Café', format: '16:9' }, words('Oi pessoal'), 2)
    expect(overlay).not.toContain('id="stage"')
    expect(overlay).toContain('"scenes":[]')
  })
})
