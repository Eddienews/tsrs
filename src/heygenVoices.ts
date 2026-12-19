import { t } from './i18n'

// HeyGen's public voices on Runware. The same ids work on HeyGen Voice 1.0,
// Turbo and Turbo Free; each speaks any of its 39 languages, set in
// speech.language. List: https://runware.ai/docs/models/heygen-voice-1-0
export const HEYGEN_FREE_MODEL = 'heygen:voice@1.0-turbo-free'

export interface HeygenVoice {
  id: string
  name: string
  style: () => string
}

export const HEYGEN_VOICES: HeygenVoice[] = [
  { id: 'fca00394b42949c2a939acd456e3291f', name: 'Bram', style: () => t('calma e suave') },
  { id: '41f17b4ebd334ac99a91c2aada5f86d7', name: 'Cecily', style: () => t('calorosa e cordial') },
  { id: '69a83c97b51a4bb5a3d0fb0ce1699431', name: 'Corinne', style: () => t('viva e animada') },
  { id: '3195f3da04c94984a0a77a4b757c8119', name: 'Elowen', style: () => t('calorosa e tranquila') },
  { id: '5f9c155f4108437f970c308c95b06e11', name: 'Ewan', style: () => t('viva e animada') },
  { id: '6ab7f456be114a109f8c8006567f638c', name: 'Felicity', style: () => t('alegre e enérgica') },
  { id: '826be797681d4b1a92042b54b3c75c64', name: 'Gareth', style: () => t('descontraída') },
  { id: '9b71011176ac49ee8d0936c36566d665', name: 'Hugh', style: () => t('firme e pausada') },
  { id: '660022d4c7ff428cbb5787685e8df571', name: 'Iona', style: () => t('viva e animada') },
  { id: 'f415c3cd23db47c1b4fe834387d26449', name: 'Jocelyn', style: () => t('viva e animada') },
  { id: '7e48c8d406b04a8089c5eb3cd057cb2e', name: 'Jonah', style: () => t('clara e profissional') },
  { id: 'd322a996ccc54505a170d5f9db7fd7dd', name: 'Kieran', style: () => t('calorosa e cordial') },
  { id: '049413e41c334753984c294d694afb5c', name: 'Lucian', style: () => t('descontraída') },
  { id: '880609d7e76e4360ba44e65f0774d4e6', name: 'Marielle', style: () => t('alegre e enérgica') },
  { id: 'aa9746e325ff46d482a54fe5bc87890f', name: 'Meredith', style: () => t('séria e contida') },
  { id: '83548de556df48ba8c09c42a57c51d85', name: 'Nadine', style: () => t('calma e tranquila') },
  { id: '48476d5a314943149b9522fb666b128a', name: 'Noelle', style: () => t('calorosa e tranquila') },
  { id: '7bb4df56d7714d33bb88ed1dde8128f6', name: 'Rory', style: () => t('alegre e enérgica') },
  { id: '75300849b571414c8d62693289cb6509', name: 'Sabrina', style: () => t('alegre e enérgica') },
  { id: '8be9884ebd16499fbe0efb274e769ed5', name: 'Simon', style: () => t('calma e suave') },
  { id: '95fae2bb58b647c58ea32e6667f86b0e', name: 'Soren', style: () => t('firme e pausada') },
  { id: 'a6752292cd204ac4a80a25fb575b1327', name: 'Tabitha', style: () => t('descontraída') },
  { id: 'f43e55ae9fb540c6b62e23081c951748', name: 'Vincent', style: () => t('pensativa e clara') },
  { id: '742d54da82fb46a8be11480d9ec6e3c3', name: 'Weston', style: () => t('calorosa e cordial') },
]

export function heygenLabel(voice: HeygenVoice): string {
  return `${voice.name} · ${voice.style()}`
}

function parse(options: string): Record<string, unknown> | null {
  if (!options.trim()) return {}
  try {
    const value = JSON.parse(options)
    return value && typeof value === 'object' && !Array.isArray(value) ? value : null
  } catch {
    return null
  }
}

// The voice id in the options' speech.voice, or '' when there is none.
export function heygenVoiceIn(options: string): string {
  const speech = parse(options)?.speech
  const voice = speech && typeof speech === 'object' ? (speech as Record<string, unknown>).voice : undefined
  return typeof voice === 'string' ? voice : ''
}

// The options with this voice in speech.voice. Other options stay; the language
// is the app's when none was set. Null when the options are not a JSON object.
export function withHeygenVoice(options: string, voice: string, language: string): string | null {
  const parsed = parse(options)
  if (!parsed) return null
  const old = parsed.speech && typeof parsed.speech === 'object' ? (parsed.speech as Record<string, unknown>) : {}
  return JSON.stringify({ ...parsed, speech: { ...old, voice, language: old.language ?? language } })
}

export function isHeygenModel(model: string): boolean {
  return model.startsWith('heygen:voice@')
}
