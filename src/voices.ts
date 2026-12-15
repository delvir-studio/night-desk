export interface Voice { ttsProvider: string; voice: string; ttsLanguage: string }
export type VoiceMap = Record<string, Voice>;

/** Defaults are Google en-US voices; override the whole map with VOICES_JSON. Verify names on the live account. */
export const DEFAULT_VOICES: VoiceMap = {
  narrator: { ttsProvider: 'Google', voice: 'en-US-Chirp3-HD-Orus', ttsLanguage: 'en-US' },
  ines: { ttsProvider: 'Google', voice: 'en-US-Journey-F', ttsLanguage: 'en-US' },
  rufus: { ttsProvider: 'Google', voice: 'en-US-Journey-D', ttsLanguage: 'en-US' },
  odette: { ttsProvider: 'Google', voice: 'en-US-Neural2-C', ttsLanguage: 'en-US' },
  gus: { ttsProvider: 'Google', voice: 'en-US-Neural2-D', ttsLanguage: 'en-US' },
  lorna: { ttsProvider: 'Google', voice: 'en-US-Neural2-F', ttsLanguage: 'en-US' },
  mabel: { ttsProvider: 'Google', voice: 'en-US-Neural2-H', ttsLanguage: 'en-US' },
  vivian: { ttsProvider: 'Google', voice: 'en-US-Neural2-G', ttsLanguage: 'en-US' },
  theo: { ttsProvider: 'Google', voice: 'en-US-Neural2-J', ttsLanguage: 'en-US' },
  dolores: { ttsProvider: 'Google', voice: 'en-US-Neural2-E', ttsLanguage: 'en-US' },
};

export function loadVoices(json = process.env.VOICES_JSON): VoiceMap {
  if (!json) return DEFAULT_VOICES;
  try { return { ...DEFAULT_VOICES, ...(JSON.parse(json) as VoiceMap) }; } catch { return DEFAULT_VOICES; }
}

/** Real genders per Google Cloud TTS voice list (docs.cloud.google.com/text-to-speech/docs/list-voices-and-types, read 2026-12-15; Journey = Chirp-HD). */
export const VOICE_GENDERS: Record<string, 'male' | 'female'> = {
  'en-US-Chirp3-HD-Orus': 'male', 'en-US-Neural2-C': 'female', 'en-US-Neural2-D': 'male', 'en-US-Neural2-E': 'female',
  'en-US-Neural2-F': 'female', 'en-US-Neural2-G': 'female', 'en-US-Neural2-H': 'female', 'en-US-Neural2-I': 'male', 'en-US-Neural2-J': 'male',
  'en-US-Journey-D': 'male', 'en-US-Journey-F': 'female', 'en-US-Journey-O': 'female',
};
