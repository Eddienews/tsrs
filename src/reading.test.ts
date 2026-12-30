import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from 'vitest'
// @ts-expect-error plain JavaScript, no types
import { quickTexts, stretches } from '../render/reading.mjs'
// @ts-expect-error plain JavaScript, no types
import { mixArgs, placeSounds } from '../render/video.mjs'
// @ts-expect-error plain JavaScript, no types
import { wordTimings } from '../render/words.mjs'

test('names the lines that leave too soon, not the labels nor what the voice says', () => {
  const said = [{ w: 'Golpistas', t: 1, end: 1.4 }, { w: 'criam', t: 1.4, end: 1.8 }, { w: 'sites.', t: 1.8, end: 2.2 }]
  const seen = [
    { text: 'Nunca entre por um link', from: 1, to: 2 },
    { text: 'Golpistas criam sites', from: 1, to: 2 },
    { text: 'Aula 1', from: 1, to: 1.5 },
    { text: 'Leva poucos minutos', from: 1, to: 4 },
  ]
  expect(quickTexts(seen, said).map((q: { text: string }) => q.text)).toEqual(['Nunca entre por um link'])
})

test('a line that comes in word by word is one line', () => {
  const lines = ['Nunca', 'Nunca clique', 'Nunca clique em', 'Nunca clique em links']
  const steps = (stay: number) =>
    Array.from({ length: 4 + stay }, (_, i) => ({ t: i / 10, lines: [[1, lines[Math.min(i, 3)]]] }))
  expect(quickTexts(stretches(steps(4))).map((q: { text: string }) => q.text)).toEqual(['Nunca clique em links'])
  expect(quickTexts(stretches(steps(20)))).toEqual([])
  // Leaving word by word adds no line of its own.
  const left = [...steps(20), { t: 2.4, lines: [[1, 'clique em links']] }, { t: 2.5, lines: [[1, 'em links']] }]
  expect(stretches(left).map((s: { text: string }) => s.text)).toEqual(['Nunca clique em links'])
  // Most of it away for seconds, then back: two short appearances, not a long one.
  const back = Array.from({ length: 61 }, (_, i) => ({ t: i / 10, lines: [[1, i < 5 || i > 58 ? lines[3] : 'Nunca']] }))
  expect(quickTexts(stretches(back))).toHaveLength(2)
})

test('a sound lands on its word and is mixed over the narration', () => {
  const scenes = [{ id: 'a', start: 1, dur: 2, words: [{ w: 'Clique', t: 1.5, end: 1.8 }, { w: 'clique.', t: 2.5, end: 2.8 }] }]
  const placed = placeSounds([{ file: 'c.wav', scene: 'a', word: 'clique', nth: 2, shift: -0.1 }, { file: 'c.wav', scene: 'a' }], scenes)
  expect(placed.map((s: { start: number }) => s.start)).toEqual([2.4, 1])
  expect(mixArgs([{ file: 'v.wav', start: 0 }], 4, null, 'o.m4a', placed).join(' ')).toContain('adelay=2400')
})

test('Whisper listens again only when the audio changes', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'tsrs-words-'))
  const audio = join(dir, 'a.wav')
  const wav = (n: number) => {
    const h = Buffer.alloc(44 + n * 2)
    h.write('RIFF', 0), h.writeUInt32LE(36 + n * 2, 4), h.write('WAVEfmt ', 8), h.writeUInt32LE(16, 16), h.writeUInt16LE(1, 20)
    h.writeUInt16LE(1, 22), h.writeUInt32LE(8000, 24), h.writeUInt32LE(16000, 28), h.writeUInt16LE(2, 32), h.writeUInt16LE(16, 34)
    h.write('data', 36), h.writeUInt32LE(n * 2, 40)
    return h
  }
  writeFileSync(audio, wav(8000))
  let heard = 0
  const options = { whisper: { language: 'pt' }, transcribe: async (files: string[]) => (heard++, files.map(() => [{ text: 'oi', t: 0.1, end: 0.4 }])) }
  const first = await wordTimings([{ text: 'Oi.', audio }], options)
  expect(await wordTimings([{ text: 'Oi.', audio }], options)).toEqual(first)
  expect(heard).toBe(1)
  writeFileSync(audio, wav(9000))
  await wordTimings([{ text: 'Oi.', audio }], options)
  expect(heard).toBe(2)
})
