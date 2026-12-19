import { describe, expect, it } from 'vitest'
import { HEYGEN_VOICES, heygenVoiceIn, withHeygenVoice } from './heygenVoices'
import { readerSource } from './media'
import { defaultSettings } from './storage'

describe('HeyGen voices', () => {
  it('puts the voice in speech, keeping the other options and a language already set', () => {
    expect(JSON.parse(withHeygenVoice('', 'v1', 'pt')!)).toEqual({ speech: { voice: 'v1', language: 'pt' } })
    const kept = withHeygenVoice('{"numberResults": 1, "speech": {"voice": "old", "language": "en"}}', 'v2', 'pt')!
    expect(JSON.parse(kept)).toEqual({ numberResults: 1, speech: { voice: 'v2', language: 'en' } })
    expect(heygenVoiceIn(kept)).toBe('v2')
  })

  it('leaves options that are not a JSON object alone', () => {
    expect(withHeygenVoice('{"speech":', 'v1', 'pt')).toBeNull()
    expect(heygenVoiceIn('[1]')).toBe('')
  })

  it('lists each voice once', () => {
    expect(new Set(HEYGEN_VOICES.map((v) => v.id)).size).toBe(HEYGEN_VOICES.length)
  })

  it('reads replies aloud with a Runware voice', () => {
    const options = withHeygenVoice('', HEYGEN_VOICES[0].id, 'pt')!
    const settings = {
      ...defaultSettings(),
      mediaKeys: { runware: 'rw' },
      readAloud: { source: 'runware', model: 'heygen:voice@1.0-turbo-free', options },
    }
    expect(readerSource(settings, false)).toEqual({ source: 'runware', model: 'heygen:voice@1.0-turbo-free', options })
  })
})
