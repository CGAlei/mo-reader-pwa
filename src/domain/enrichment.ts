export const AI_SETTINGS_VERSION = 3;
export const WORD_INSIGHT_VERSION = 2;

export type CredentialStorage = 'device' | 'session';
export type ElevenLabsProfile = 'teacher' | 'neutral' | 'natural' | 'expressive';
export type ElevenLabsModel = 'eleven_v4' | 'eleven_v3';

export interface AiSettings {
  version: 3;
  openRouterWordModel: string;
  openRouterWordFallbackModel: string;
  openRouterContextModel: string;
  openRouterContextFallbackModel: string;
  azureRegion: string;
  azureVoice: string;
  azureStyle: string;
  azureSpeed: number;
  elevenLabsVoiceId: string;
  elevenLabsVoiceName: string;
  elevenLabsModel: ElevenLabsModel;
  elevenLabsProfile: ElevenLabsProfile;
  elevenLabsStability: number;
  elevenLabsSimilarity: number;
  credentialStorage: CredentialStorage;
}

export interface AiSecrets {
  openRouterApiKey: string;
  azureSpeechApiKey: string;
  elevenLabsApiKey: string;
}

export interface WordInsightExample {
  zh: string;
  pinyin: string;
}

export type WordPartOfSpeech = 'noun' | 'verb' | 'adjective' | 'adverb' | 'pronoun' | 'numeral' | 'classifier' | 'preposition' | 'conjunction' | 'particle' | 'auxiliary' | 'idiom' | 'phrase' | 'other';
export type WordRelationType = 'synonym' | 'antonym' | 'alternative' | 'collocation';

export interface WordRelation {
  word: string;
  type: WordRelationType;
}

export interface WordLinguistics {
  partOfSpeech: WordPartOfSpeech[];
  semanticTags: string[];
  relatedWords: WordRelation[];
  generation?: {
    provider: 'openrouter';
    model: string;
    promptVersion: number;
    generatedAt: string;
    inputTokens?: number;
    outputTokens?: number;
    costUsd?: number;
  };
}

export const PART_OF_SPEECH_LABELS: Record<WordPartOfSpeech, string> = {
  noun: 'Sustantivo', verb: 'Verbo', adjective: 'Adjetivo', adverb: 'Adverbio', pronoun: 'Pronombre', numeral: 'Numeral', classifier: 'Clasificador', preposition: 'Preposición', conjunction: 'Conjunción', particle: 'Partícula', auxiliary: 'Auxiliar', idiom: 'Chengyu', phrase: 'Expresión', other: 'Otro',
};

export interface WordInsight {
  version: 2;
  word: string;
  pinyin: string;
  explanationZh: string;
  examples: [WordInsightExample, WordInsightExample];
  usage: {
    frequency: 'cotidiana' | 'frecuente' | 'situacional' | 'formal' | 'literaria' | 'rara';
    memorize: boolean;
    preferredAlternativeZh: string | null;
  };
  /** Formas de decirlo, ya limpias. Opcional: las fichas antiguas no lo tienen. */
  alternativesZh?: string[];
  linguistics?: WordLinguistics;
  generation: {
    provider: 'openrouter';
    model: string;
    promptVersion: number;
    generatedAt: string;
    inputTokens?: number;
    outputTokens?: number;
    costUsd?: number;
  };
  audio?: {
    provider: 'elevenlabs' | 'azure-speech' | 'minimax';
    voice: string;
    generatedAt: string;
    mimeType: string;
    characterCount: number;
  };
}

export type WordEventType =
  | 'word_tapped'
  | 'word_card_opened'
  | 'lexical_generated'
  | 'insight_requested'
  | 'insight_generated'
  | 'insight_failed'
  | 'audio_requested'
  | 'audio_generated'
  | 'audio_played'
  | 'favorite_changed'
  | 'organization_changed'
  | 'classification_updated';

export type WordCollectionStatus = 'active' | 'archived' | 'ignored';

export interface WordInteractionEvent {
  id: string;
  type: WordEventType;
  word: string;
  sessionId?: string;
  occurredAt: string;
  provider?: string;
  model?: string;
  costUsd?: number;
  favorite?: boolean;
  tags?: string[];
  collectionStatus?: WordCollectionStatus;
  linguistics?: WordLinguistics;
}

export interface WordRecord {
  version: 2;
  word: string;
  pinyin: string;
  meaning: string;
  lexicalStatus?: 'reviewed' | 'provisional';
  lexicalProvider?: string;
  lexicalModel?: string;
  lexicalGeneratedAt?: string;
  firstSeenAt: string;
  lastSeenAt: string;
  lastTapAt?: string;
  tapCount: number;
  longPressCount: number;
  insightGenerationCount: number;
  audioPlayCount: number;
  interestScore: number;
  favorite: boolean;
  tags: string[];
  collectionStatus: WordCollectionStatus;
  statusChangedAt?: string;
  partOfSpeech: WordPartOfSpeech[];
  semanticTags: string[];
  relatedWords: WordRelation[];
  classificationGeneratedAt?: string;
  hasInsight: boolean;
  hasAudio: boolean;
  insightGeneratedAt?: string;
  audioGeneratedAt?: string;
  lastAudioPlayedAt?: string;
  sessionIds: string[];
}

export const DEFAULT_AI_SETTINGS: AiSettings = {
  version: AI_SETTINGS_VERSION,
  openRouterWordModel: 'deepseek/deepseek-v4.1-flash',
  openRouterWordFallbackModel: 'tencent/hy3',
  openRouterContextModel: 'deepseek/deepseek-v4.1-flash',
  openRouterContextFallbackModel: 'tencent/hy3',
  azureRegion: '',
  azureVoice: 'zh-CN-Yunxi:DragonHDFlashLatestNeural',
  azureStyle: 'chat',
  azureSpeed: 1,
  elevenLabsVoiceId: '',
  elevenLabsVoiceName: '',
  elevenLabsModel: 'eleven_v4',
  elevenLabsProfile: 'teacher',
  elevenLabsStability: 0.45,
  elevenLabsSimilarity: 0.8,
  credentialStorage: 'device',
};

export const EMPTY_AI_SECRETS: AiSecrets = {
  openRouterApiKey: '',
  azureSpeechApiKey: '',
  elevenLabsApiKey: '',
};

export function maskSecret(secret: string): string {
  const trimmed = secret.trim();
  if (!trimmed) return 'Sin configurar';
  return `••••••••••••${trimmed.slice(-4)}`;
}

export function isCompactChineseParagraph(value: string): boolean {
  const compact = value.trim();
  if (compact.length < 35 || compact.length > 180 || /[\r\n]/.test(compact)) return false;
  const meaningful = [...compact].filter((character) => !/[\s，。！？、；：“”‘’（）,.!?;:'"()-]/.test(character));
  if (!meaningful.length) return false;
  const chinese = meaningful.filter((character) => /[\u3400-\u9fff]/.test(character));
  return chinese.length / meaningful.length >= 0.8;
}

export function buildChineseTtsText(insight: WordInsight): string {
  return [insight.word, insight.explanationZh, ...insight.examples.map((example) => example.zh)]
    .map((part) => part.trim().replace(/[。！？]+$/, ''))
    .filter(Boolean)
    .join('。') + '。';
}
