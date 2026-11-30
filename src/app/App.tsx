import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Transcript } from '../components/Transcript';
import { WordCollectionScreen } from '../components/WordCollectionScreen';
import { SrsReviewScreen } from '../components/SrsReviewScreen';
import { ListeningScreen } from '../components/ListeningScreen';
import { UiIcon } from '../components/UiIcon';
import { PlaybackTimeline } from '../components/PlaybackTimeline';
import { KaraokePerformanceMonitor } from '../components/KaraokePerformanceMonitor';
import { ContextualExplanationScreen } from '../components/ContextualExplanationScreen';
import { InteractScreen } from '../components/InteractScreen';

// Los modales solo se usan bajo demanda: cargarlos en diferido reduce el
// JavaScript inicial, clave en tablets de gama baja.
const WordDetailsModal = lazy(() => import('../components/WordDetailsModal').then((module) => ({ default: module.WordDetailsModal })));
const GeneratedTextReviewModal = lazy(() => import('../components/GeneratedTextReviewModal').then((module) => ({ default: module.GeneratedTextReviewModal })));
const AiSettingsModal = lazy(() => import('../components/AiSettingsModal').then((module) => ({ default: module.AiSettingsModal })));
const SessionExportModal = lazy(() => import('../components/SessionExportModal').then((module) => ({ default: module.SessionExportModal })));
const ReusePackageModal = lazy(() => import('../components/ReusePackageModal').then((module) => ({ default: module.ReusePackageModal })));
const UploadedAudioSessionModal = lazy(() => import('../components/UploadedAudioSessionModal').then((module) => ({ default: module.UploadedAudioSessionModal })));
const ContextualExplanationModal = lazy(() => import('../components/ContextualExplanationModal').then((module) => ({ default: module.ContextualExplanationModal })));
import { buildWordRangeText } from '../domain/session-export';
import type { ContextualExplanation } from '../domain/contextual-explanation';
import { CONTEXTUAL_AUDIO_VERSION, contextualAudioIsUsable, contextualAudioSignature, contextualAudioText, contextualExplanationKey, type ContextualAudioRecord } from '../domain/contextual-audio';
import { parseDictionaryText } from '../domain/dictionary-parser';
import { lexicalEntryToDictionary } from '../domain/lexicon';
import { buildHudTimeline, findHudEntry, firstMeanings, type HudTimelineEntry } from '../domain/hud';
import { hasLexicalEntry as hasLexicalEntryValue } from '../domain/dictionary-entry';
import { scanLibraryFiles } from '../domain/library-scanner';
import { buildLibraryTree, collectLibraryFolderPaths, findLibraryFolder, inferLibraryRootName, libraryBreadcrumbs, nearestExistingFolderPath, searchLibraryTree, type LibraryTreeFolder } from '../domain/library-tree';
import { DERIVED_COLLECTION, generatedSessionDirectory, getSessionLibraryLocation, IMPORTED_COLLECTION, INBOX_TOPIC, rootContainsTopicLibraries, sessionMatchesDestination, unclassifiedImportDirectory } from '../domain/library-organization';
import { buildTimedSubtitleSegments, mergeTranslations, parseSessionJson } from '../domain/session-parser';
import { DEFAULT_SUBTITLE_COLOR, normalizeSubtitleColor } from '../domain/subtitle-colors';
import { isCleanTranslation, translationQualityReport } from '../domain/subtitle-integrity';
import { AUTO_SUBTITLE_FONT_SIZE, normalizeSubtitleFontSize, stepSubtitleFontSize, subtitleFontCss } from '../domain/subtitle-typography';
import { anchoredScrollTop, findActiveIndex } from '../domain/timeline';
import {
  buildLineStartTimes,
  continuousTimelineScrollTarget,
  estimateCruiseScrollVelocity,
  stepTeleprompterScroll,
} from '../domain/scroll-motion';
import { hasHanCharacter } from '../domain/tone-annotations';
import {
  buildTranscriptWindow,
  lineIndexAtScroll,
  shouldReuseTranscriptWindow,
  TRANSCRIPT_WINDOW_MIN_WORDS,
  type TranscriptWindow,
} from '../domain/transcript-window';
import { exceedsPressMovement, LONG_PRESS_DELAY_MS } from '../domain/press-gesture';
import type { DictionaryEntry, DictionaryIndex, LibraryFile, ParsedSession, ReaderSession, WordTiming } from '../domain/models';
import { EMPTY_AI_SECRETS, type AiSecrets, type AiSettings, type WordCollectionStatus, type WordInsight, type WordRecord } from '../domain/enrichment';
import type { SrsCardRecord, SrsRating, SrsSettings } from '../domain/srs';
import { buildSessionListeningQueue } from '../domain/listening';
import { looksCharacterSegmented, segmentChineseWordTimingsWithJieba } from '../domain/chinese-segmentation';
import { clearAiSecrets, loadAiSecrets, loadAiSecretsSavedAt, loadAiSettings, mergeAiSecrets, saveAiSettings } from '../services/ai-settings';
import { clearLibraryPointers, loadDirectoryHandle, saveDirectoryHandle, saveLibraryPaths } from '../services/directory-persistence';
import { collectDirectoryFileHandles, directoryPermissionStatus, ensureDirectoryPermission, filesFromInput, libraryFilesFromHandleReferences, libraryFilesFromPaths, materializeLibraryFile, normalizeLibraryPath, pickDirectoryHandle, requestDirectoryPermission, supportsDirectoryPicker, walkDirectoryReport, writeGeneratedSession, writeSessionTranslation, writeTranslationToSessionFolder, type FileSystemDirectoryHandleLike, type LibraryFileHandleReference } from '../services/filesystem';
import { withTimeout } from '../services/async';
import { clearLibraryCatalog, loadLibraryCatalog, loadLibraryCatalogSync, saveLibraryCatalog, type LibraryCatalog } from '../services/library-catalog';
import { clearLibraryNavigation, loadLibraryNavigation, saveLibraryNavigation } from '../services/library-navigation';
import { configureMediaSession, updateMediaPosition } from '../services/media-session';
import { getLastSessionId, getProgress, loadPreferences, saveLastSessionId, savePreferences, saveProgress } from '../services/persistence';
import { getBackupStatus, type BackupStatus } from '../services/backup-status';
import { getLibraryId, getRecentSessions, saveRecentSession } from '../services/recent-sessions';
import { FAVORITE_SESSIONS_CHANGED_EVENT, getFavoriteSessions, toggleSessionFavorite, type FavoriteSessionStore } from '../services/favorite-sessions';
import { loadContextualAudio, loadContextualExplanation, loadInsightAudio, loadWordInsight, recordContextualActivity, saveContextualAudio, saveContextualExplanation, saveInsightAudio, saveWordInsight } from '../services/enrichment-storage';
import { deleteWordCollocations, loadAllCollocationSets, loadCollocationAudio, loadCollocationAudioKeys, recordCollocationPlayed } from '../services/collocations-storage';
import { deleteTutorExplanationsForWord, loadAllTutorExplanations, loadTutorAudio, loadTutorAudioKeys, saveTutorAudio, saveTutorExplanation } from '../services/tutor-storage';
import { acceptExternalTutorAudio, buildTutorSpeechText, generateTutorExplanation, synthesizeTutorAudio } from '../services/tutor-ai';
import type { TutorExplanationRecord } from '../domain/tutor';
import { classifyWordInsight, generateLexicalEntry, generateReuseChineseText, generateWordInsight } from '../services/openrouter';
import { generateContextualExplanation } from '../services/contextual-explanation';
import { buildSessionWordTimings, forcedAlignSessionAudio, synthesizeSessionWithAlignment, transcribeSessionAudio } from '../services/elevenlabs';
import { MAX_DERIVED_SESSION_CHARACTERS } from '../domain/reuse-package';
import { getTextModel } from '../domain/text-models';
import { canSynthesizeWithFallback, synthesizePreferredChineseText, synthesizeWordInsight, type WordTtsPreference } from '../services/tts-fallback';
import { deleteWordPermanently, getAllWordRecords, migrateWordRecords, recordWordInteraction, setWordFavorite, setWordLinguistics, updateWordOrganization } from '../services/word-records';
import { getAllSrsCards, loadSrsSettings, reviewSrsCard, saveSrsSettings, setWordReviewActive } from '../services/srs';
import { loadStoredBackupDictionary } from '../services/dictionary-backup';
import { clearGeneratedSessionDraft, loadGeneratedSessionDraft, saveAndVerifyGeneratedSessionDraft, saveGeneratedSessionDraft } from '../services/generated-session-drafts';
import { clearSessionTranslationJob, getSessionTranslationJobProgress, translateSessionSegments, type SessionTranslationResult } from '../services/session-translation';
import { deleteSessionTranslation, loadSessionTranslation, saveSessionTranslation } from '../services/session-translations-storage';
import { createSessionSentenceIndex, saveSessionSentenceIndex, sessionSearchSignature, clearSessionSentenceIndexes } from '../services/session-sentence-index';
import { sortReferencesForWord } from '../domain/reference-display';
import { isDerivedSessionName, sessionDisplayName } from '../domain/session-display';
import { referenceSearchWarning } from '../domain/reference-policy';
import { PLAYBACK_SPEEDS, normalizePlaybackSpeed } from '../domain/playback';
import { mergeReferenceLists, type SentenceReference } from '../domain/word-references';
import { pushWordModalStack, popWordModalStack } from '../domain/word-modal-stack';
import { findCharacterMatches } from '../domain/character-relations';
import { deleteReferencesForWord, loadReferencedWords, loadReferencesForWord } from '../services/word-references-storage';
import { searchSessionsForWord } from '../services/session-reference-search';
import { deleteOrphanedReferenceAudio, loadReferenceAudio } from '../services/reference-audio-storage';
import { generateReferenceAudio } from '../services/reference-audio-generation';
import { validateUploadedSessionAudio } from '../services/audio-validation';
import bundledLexiconText from '../assets/lexicon-core.v1.jsonl?raw';

const DEFAULT_PREFERENCES = { speed: 1, volume: 1, fontSize: 34, fontFamily: 'Taipei', showSubtitles: true, showSavedWords: false, showTones: true, sessionListeningPreview: false, theme: 'sage-mist', effects: 'full', controlsMode: 'compact' as const, subtitleColor: DEFAULT_SUBTITLE_COLOR, subtitleFontSize: AUTO_SUBTITLE_FONT_SIZE };
const KARAOKE_SAMPLE_INTERVAL_MS = 32;
const TAP_DELAY_MS = 260;
const INITIAL_WORD_COUNT = 800;
const WORD_TTS_PREFERENCE_KEY = 'mo-reader-pwa:word-tts-preference:v1';
const BUNDLED_DICTIONARY = parseDictionaryText(bundledLexiconText);
const READER_FONTS = [
  ['Taipei', 'Taipei Sans'],
  ['Dian', 'Dian · Caligráfica'],
  ['Zixiao', 'Zixiao · Caligráfica'],
  ['Tsanger', 'Tsanger · Caligráfica'],
  ['OPPOSans', 'OPPOSans'],
  ['system-ui', 'Sistema'],
] as const;

interface TranscriptMetrics {
  tops: Int32Array;
  heights: Int32Array;
  lineStarts: number[];
  lineEnds: number[];
  lineStartTimes: number[];
  lineTops: number[];
  lineBottoms: number[];
  lineForWord: Int32Array;
  contentTop: number;
  contentBottom: number;
  clientHeight: number;
  scrollHeight: number;
  fontSize: number;
  fontFamily: string;
  showTones: boolean;
}

async function readJson(file: File, kind: string): Promise<unknown> {
  try {
    return JSON.parse(await withTimeout(file.text(), 20_000, `La lectura de ${kind} no respondió.`)) as unknown;
  } catch (reason) {
    throw new Error(`No se pudo leer ${kind} "${file.name}".`, { cause: reason });
  }
}

function isPermissionError(reason: unknown): boolean {
  if (reason instanceof DOMException && (reason.name === 'SecurityError' || reason.name === 'NotAllowedError')) return true;
  const message = reason instanceof Error ? reason.message : '';
  return /not followed by the user agent|user activation|not allowed|permission/i.test(message);
}

function playSafely(audio: HTMLAudioElement | null): void {
  if (!audio) return;
  void audio.play().catch((reason: unknown) => {
    console.warn('[Mo Reader] Chrome bloqueó el inicio de audio.', reason);
  });
}

async function copyToClipboard(text: string): Promise<void> {
  if (navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(text);
    return;
  }
  const area = document.createElement('textarea');
  area.value = text;
  area.style.position = 'fixed';
  area.style.opacity = '0';
  document.body.append(area);
  area.select();
  const copied = document.execCommand('copy');
  area.remove();
  if (!copied) throw new Error('El navegador no permitió copiar.');
}

function safeSessionName(value: string, fallback: string): string {
  return value.replace(/[\\/:*?"<>|]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 90) || fallback;
}

const BACKUP_REMINDER_CHANGES = 40;
const BACKUP_REMINDER_DAYS = 14;

function backupReminderNeeded(status: BackupStatus): boolean {
  if (status.pendingChanges >= BACKUP_REMINDER_CHANGES) return true;
  if (!status.lastBackupAt) return status.pendingChanges > 0;
  return Date.now() - Date.parse(status.lastBackupAt) > BACKUP_REMINDER_DAYS * 86_400_000;
}

function downloadBlobFile(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  document.body.append(link);
  link.click();
  link.remove();
  // 60 s: en enlaces lentos o móviles, revocar demasiado pronto trunca la descarga.
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

function downloadEmergencyAudio(audio: Blob, requestedName: string): void {
  downloadBlobFile(audio, `${safeSessionName(requestedName, 'sesion')}-recuperacion.mp3`);
}

// Brave y otros navegadores sin File System Access no pueden escribir en
// carpetas: en ese caso guardamos en IndexedDB y ofrecemos descargar el archivo.
function isFolderWritable(): boolean {
  return supportsDirectoryPicker();
}

function missingFolderMessage(): string {
  return isFolderWritable()
    ? 'Selecciona primero la carpeta de sesiones.'
    : 'Este navegador no permite escribir en carpetas. Para guardar sesiones o traducciones en el disco usa Chromium.';
}

function uniqueSessionName(desired: string, topic: string, collection: typeof IMPORTED_COLLECTION | typeof DERIVED_COLLECTION, existing: ReaderSession[]): string {
  if (!existing.some((session) => sessionMatchesDestination(session, topic, collection) && session.name === desired)) return desired;
  let index = 2;
  let candidate = `${desired} · ${index}`;
  while (existing.some((session) => sessionMatchesDestination(session, topic, collection) && session.name === candidate)) candidate = `${desired} · ${++index}`;
  return candidate;
}

// Reconstruye la lista recordada sin tocar el disco. Los archivos se resuelven
// recién al abrir una sesión, usando el handle conectado en ese momento.
function catalogToSessions(
  catalog: LibraryCatalog,
  getRoot: () => FileSystemDirectoryHandleLike | null,
): ReaderSession[] {
  const lazyFile = (path: string): LibraryFile => ({
    path,
    handle: {
      getFile: async () => {
        const root = getRoot();
        if (!root) throw new Error('La biblioteca está desconectada. Reconectá la carpeta para abrirla.');
        const entry = libraryFilesFromPaths(root, [path])[0];
        return (await materializeLibraryFile(entry)).file;
      },
    },
  });
  return catalog.sessions.map((session) => ({
    id: session.id,
    category: session.category,
    name: session.name,
    folderPath: session.folderPath,
    audio: lazyFile(session.audioPath),
    transcript: lazyFile(session.transcriptPath),
    ...(session.translationPath ? { translation: lazyFile(session.translationPath) } : {}),
  }));
}

export function App() {
  const initialPreferences = useMemo(() => loadPreferences(DEFAULT_PREFERENCES), []);
  const initialAiSettings = useMemo(() => loadAiSettings(), []);
  const initialSrsSettings = useMemo(() => loadSrsSettings(), []);
  const initialCatalog = useMemo(() => loadLibraryCatalogSync(), []);
  const audioRef = useRef<HTMLAudioElement>(null);
  const wordRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const transcriptRef = useRef<HTMLDivElement>(null);
  const objectUrlRef = useRef<string | null>(null);
  const animationRef = useRef<number | null>(null);
  const saveTimerRef = useRef<number | null>(null);
  const sleepTimerRef = useRef<number | null>(null);
  const hudTransitionRef = useRef<number | null>(null);
  const tapTimerRef = useRef<number | null>(null);
  const pressGestureRef = useRef<{ pointerId: number; index: number; startX: number; startY: number; timer: number } | null>(null);
  const suppressedClickRef = useRef<{ index: number; until: number } | null>(null);
  const wordModalHistoryRef = useRef(false);
  const wordModalClosingRef = useRef(false);
  const wordModalStackRef = useRef<string[]>([]);
  const collectionHistoryRef = useRef(false);
  const reviewHistoryRef = useRef(false);
  const interactHistoryRef = useRef(false);
  const wordModalWordRef = useRef<string | null>(null);
  const wordModalContextRef = useRef('');
  const insightAudioRef = useRef<HTMLAudioElement | null>(null);
  const insightAudioUrlRef = useRef<string | null>(null);
  const referencesSearchAbortRef = useRef<AbortController | null>(null);
  const referencesWordRef = useRef<string | null>(null);
  const referencesSearchedWordRef = useRef<string | null>(null);
  const referenceClipAudioRef = useRef<HTMLAudioElement | null>(null);
  const referenceClipTimerRef = useRef<number | null>(null);
  const referenceClipListenerRef = useRef<(() => void) | null>(null);
  const referenceClipSourceUrlRef = useRef<string | null>(null);
  const referencePlaybackTokenRef = useRef(0);
  const referenceTtsAudioRef = useRef<HTMLAudioElement | null>(null);
  const referenceTtsUrlRef = useRef<string | null>(null);
  const tutorAudioRef = useRef<HTMLAudioElement | null>(null);
  const tutorAudioUrlRef = useRef<string | null>(null);
  const collectionListAudioRef = useRef<HTMLAudioElement | null>(null);
  const collectionListAudioUrlRef = useRef<string | null>(null);
  const lastClockUpdateRef = useRef(0);
  const parsedTimelineRef = useRef<ParsedSession | null>(null);
  const hudTimelineRef = useRef<readonly HudTimelineEntry[]>([]);
  const activeWordIndexRef = useRef(-1);
  const activeSegmentIndexRef = useRef(-1);
  const translationAbortRef = useRef<AbortController | null>(null);
  const subtitlePanelRef = useRef<HTMLElement | null>(null);
  const subtitleSizeRef = useRef<HTMLDivElement | null>(null);
  const subtitleSizeTimerRef = useRef<number | null>(null);
  const textReviewResolverRef = useRef<((text: string | null) => void) | null>(null);
  const targetHudEntryRef = useRef<HudTimelineEntry | null>(null);
  const previousActiveWordRef = useRef(-1);
  const lastTrackedWordIndexRef = useRef(-1);
  const lastTrackedAudioTimeRef = useRef(-1);
  const scrollTargetRef = useRef(0);
  const scrollFrameTimeRef = useRef(0);
  const scrollPositionRef = useRef(0);
  const scrollVelocityRef = useRef(0);
  const transcriptMetricsRef = useRef<TranscriptMetrics | null>(null);
  const lastTranscriptWidthRef = useRef(0);
  const playingRef = useRef(false);
  const renderedWordCountRef = useRef(0);
  const transcriptWindowRef = useRef<TranscriptWindow | null>(null);
  const karaokeConfigRef = useRef({
    fontSize: initialPreferences.fontSize,
    fontFamily: initialPreferences.fontFamily,
    showTones: initialPreferences.showTones,
    screen: 'reader' as 'reader' | 'words' | 'review' | 'interact' | 'session-listening' | 'explanations',
  });
  const readerPositionRef = useRef<{ sessionId: string; activeWordIndex: number; wordViewportOffset: number; scrollTop: number } | null>(null);
  const sessionLoadMetricsRef = useRef<{ name: string; startedAt: number; parsedAt: number; words: number } | null>(null);
  const parsedSessionCacheRef = useRef(new Map<string, ParsedSession>());
  const sessionLoadRequestRef = useRef(0);
  const fallbackDirectoryInput = useRef<HTMLInputElement>(null);
  const storedDirectoryRef = useRef<Awaited<ReturnType<typeof loadDirectoryHandle>>>(null);
  const directoryHandlesRef = useRef(new Map<string, FileSystemDirectoryHandleLike>());
  const libraryIdRef = useRef(initialCatalog?.libraryId ?? 'files:default');
  const initialCatalogSessions = useMemo(() => (
    initialCatalog ? catalogToSessions(initialCatalog, () => storedDirectoryRef.current) : []
  ), [initialCatalog]);
  const initialTree = useMemo(() => (
    initialCatalog ? buildLibraryTree(initialCatalogSessions, initialCatalog.libraryName) : null
  ), [initialCatalog, initialCatalogSessions]);
  const initialNavigation = useMemo(() => (
    initialCatalog ? loadLibraryNavigation(initialCatalog.libraryId) : null
  ), [initialCatalog]);
  const initialFolderPaths = useMemo(() => (
    new Set(initialTree ? collectLibraryFolderPaths(initialTree) : [])
  ), [initialTree]);
  const [sessions, setSessions] = useState<ReaderSession[]>(initialCatalogSessions);
  const [restoredDictionary, setRestoredDictionary] = useState<DictionaryIndex>(new Map());
  const [dictionary, setDictionary] = useState<DictionaryIndex>(new Map());
  const [activeSession, setActiveSession] = useState<ReaderSession | null>(null);
  const activeSessionRef = useRef<ReaderSession | null>(null);
  const [parsed, setParsed] = useState<ParsedSession | null>(null);
  const [libraryRootName, setLibraryRootName] = useState(initialCatalog?.libraryName ?? '');
  const [treeCurrentPath, setTreeCurrentPath] = useState(() => {
    const saved = initialNavigation?.currentPath ?? '';
    if (!initialTree) return '';
    return findLibraryFolder(initialTree, saved) ? saved : nearestExistingFolderPath(initialTree, saved);
  });
  const [expandedFolders, setExpandedFolders] = useState<Set<string>>(() => (
    new Set((initialNavigation?.expanded ?? []).filter((path) => initialFolderPaths.has(path)))
  ));
  const [libraryOpen, setLibraryOpen] = useState(true);
  const [sessionExportOpen, setSessionExportOpen] = useState(false);
  const [reusePackageSource, setReusePackageSource] = useState<'session' | 'collection' | null>(null);
  const [textReviewRequest, setTextReviewRequest] = useState<{ text: string; model: string } | null>(null);
  const [uploadedAudioOpen, setUploadedAudioOpen] = useState(false);
  const [excerptSelectionMode, setExcerptSelectionMode] = useState(false);
  const [excerptSelectionStart, setExcerptSelectionStart] = useState<number | null>(null);
  const [excerptSelectionEnd, setExcerptSelectionEnd] = useState<number | null>(null);
  const [excerptSelectionStatus, setExcerptSelectionStatus] = useState('');
  const [contextualExplanationOpen, setContextualExplanationOpen] = useState(false);
  const [savedContextualExplanation, setSavedContextualExplanation] = useState<ContextualExplanation | null>(null);
  const [contextualLibraryRevision, setContextualLibraryRevision] = useState(0);
  const [loading, setLoading] = useState('');
  const [error, setError] = useState('');
  const [translationStatus, setTranslationStatus] = useState('');
  const [translationNotice, setTranslationNotice] = useState<{ message: string; action?: { label: string; run: () => void } } | null>(null);
  const [wordTtsPreference, setWordTtsPreference] = useState<WordTtsPreference>(() => {
    const stored = localStorage.getItem(WORD_TTS_PREFERENCE_KEY);
    return stored === 'azure-speech' || stored === 'elevenlabs' ? stored : 'auto';
  });
  const [translationResumeProgress, setTranslationResumeProgress] = useState<{ completed: number; total: number } | null>(null);
  const [needsLibraryPermission, setNeedsLibraryPermission] = useState(false);
  const [libraryProgress, setLibraryProgress] = useState<{ directories: number; files: number; path: string } | null>(null);
  const [libraryNotice, setLibraryNotice] = useState('');
  const [pendingSessionId, setPendingSessionId] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [libraryMode, setLibraryMode] = useState<'tree' | 'recent' | 'favorites'>('tree');
  const [libraryToolsOpen, setLibraryToolsOpen] = useState(false);
  const [favoriteSessions, setFavoriteSessions] = useState<FavoriteSessionStore>(() => getFavoriteSessions());
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(() => normalizePlaybackSpeed(initialPreferences.speed));
  const [volume, setVolume] = useState(initialPreferences.volume);
  const [showSubtitles, setShowSubtitles] = useState(initialPreferences.showSubtitles);
  const [showSavedWords, setShowSavedWords] = useState(initialPreferences.showSavedWords);
  const [showTones, setShowTones] = useState(initialPreferences.showTones);
  const [sessionListeningPreview, setSessionListeningPreview] = useState(initialPreferences.sessionListeningPreview);
  const [fontSize, setFontSize] = useState(initialPreferences.fontSize);
  const [fontFamily, setFontFamily] = useState(initialPreferences.fontFamily);
  const [theme, setTheme] = useState(initialPreferences.theme);
  const [subtitleColor, setSubtitleColor] = useState(() => normalizeSubtitleColor(initialPreferences.subtitleColor));
  const [subtitleFontSize, setSubtitleFontSize] = useState(() => normalizeSubtitleFontSize(initialPreferences.subtitleFontSize));
  const [subtitleSizeOpen, setSubtitleSizeOpen] = useState(false);
  const [effects, setEffects] = useState(initialPreferences.effects);
  const [controlsMode, setControlsMode] = useState(initialPreferences.controlsMode);
  const [sleepMinutes, setSleepMinutes] = useState(0);
  const [updateRegistration, setUpdateRegistration] = useState<ServiceWorkerRegistration | null>(null);
  const [backupStatus, setBackupStatus] = useState<BackupStatus>(() => getBackupStatus());
  const [backupReminderDismissed, setBackupReminderDismissed] = useState(false);
  const [displayedHudEntry, setDisplayedHudEntry] = useState<HudTimelineEntry | null>(null);
  const [targetHudEntry, setTargetHudEntry] = useState<HudTimelineEntry | null>(null);
  const [activeSegmentIndex, setActiveSegmentIndex] = useState(-1);
  const [hudFading, setHudFading] = useState(false);
  const [renderedWordCount, setRenderedWordCount] = useState(0);
  const [transcriptWindow, setTranscriptWindow] = useState<TranscriptWindow | null>(null);
  const [transcriptMetricsVersion, setTranscriptMetricsVersion] = useState(0);
  const [wordModalEntry, setWordModalEntry] = useState<DictionaryEntry | null>(null);
  const [wordModalTrail, setWordModalTrail] = useState<string[]>([]);
  const [wordModalInsight, setWordModalInsight] = useState<WordInsight | null>(null);
  const [lexicalStatus, setLexicalStatus] = useState<'idle' | 'loading' | 'error'>('idle');
  const [lexicalError, setLexicalError] = useState('');
  const [insightStatus, setInsightStatus] = useState<'idle' | 'loading' | 'error'>('idle');
  const [insightError, setInsightError] = useState('');
  const [insightAudioStatus, setInsightAudioStatus] = useState<'idle' | 'loading' | 'playing' | 'error'>('idle');
  const [insightAudioError, setInsightAudioError] = useState('');
  const [references, setReferences] = useState<SentenceReference[]>([]);
  const [referencesStatus, setReferencesStatus] = useState<'idle' | 'loading' | 'error'>('idle');
  const [referencesError, setReferencesError] = useState('');
  const [referencesProgress, setReferencesProgress] = useState<{ done: number; total: number; references: number } | null>(null);
  const [referencesLimitReached, setReferencesLimitReached] = useState(false);
  const [referencesVisibleCount, setReferencesVisibleCount] = useState(20);
  const [playingReferenceId, setPlayingReferenceId] = useState<string | null>(null);
  const [referenceAudioStatus, setReferenceAudioStatus] = useState<Record<string, 'loading' | 'error'>>({});
  const [referenceAudioError, setReferenceAudioError] = useState('');
  const [tutorRecord, setTutorRecord] = useState<TutorExplanationRecord | null>(null);
  const [tutorStatus, setTutorStatus] = useState<'idle' | 'loading' | 'error'>('idle');
  const [tutorError, setTutorError] = useState('');
  const [tutorAudioStatus, setTutorAudioStatus] = useState<'idle' | 'loading' | 'playing' | 'error'>('idle');
  const [tutorAudioError, setTutorAudioError] = useState('');
  const [tutorSuggestions, setTutorSuggestions] = useState<string[]>([]);
  const [aiSettingsOpen, setAiSettingsOpen] = useState(false);
  const [aiSettings, setAiSettings] = useState<AiSettings>(initialAiSettings);
  const [aiSecrets, setAiSecrets] = useState<AiSecrets>({ ...EMPTY_AI_SECRETS });
  const [aiSecretsSavedAt, setAiSecretsSavedAt] = useState<string | null>(null);
  const [aiSecretsError, setAiSecretsError] = useState('');
  const [screen, setScreen] = useState<'reader' | 'words' | 'review' | 'interact' | 'session-listening' | 'explanations'>('reader');
  const [sessionPreviewRecords, setSessionPreviewRecords] = useState<WordRecord[]>([]);
  const [wordRecords, setWordRecords] = useState<WordRecord[]>([]);
  const [wordRecordsLoading, setWordRecordsLoading] = useState(false);
  const [collectionPlayingWord, setCollectionPlayingWord] = useState<string | null>(null);
  const [srsCards, setSrsCards] = useState<SrsCardRecord[]>([]);
  const [referenceWords, setReferenceWords] = useState<ReadonlySet<string>>(() => new Set());
  const [tutorWords, setTutorWords] = useState<ReadonlySet<string>>(() => new Set());
  const [collocationAudioWords, setCollocationAudioWords] = useState<ReadonlySet<string>>(() => new Set());
  const [tutorAudioWords, setTutorAudioWords] = useState<ReadonlySet<string>>(() => new Set());
  const [collectionAudio, setCollectionAudio] = useState<{ word: string; type: 'insight' | 'collocation' | 'tutor'; key: string } | null>(null);
  const [srsLoading, setSrsLoading] = useState(false);
  const [srsSettings, setSrsSettings] = useState<SrsSettings>(initialSrsSettings);
  const savedWords = useMemo(
    () => new Set(wordRecords.filter((record) => record.collectionStatus === 'active').map((record) => record.word.trim())),
    [wordRecords],
  );
  const activeTutorWords = useMemo(
    () => new Set([...tutorWords].filter((word) => savedWords.has(word))),
    [savedWords, tutorWords],
  );
  const activeTutorAudioWords = useMemo(
    () => new Set([...tutorAudioWords].filter((word) => savedWords.has(word))),
    [savedWords, tutorAudioWords],
  );
  const favoriteWords = useMemo(() => new Set(wordRecords.filter((record) => record.favorite).map((record) => record.word)), [wordRecords]);
  const availableSessionIds = useMemo(() => new Set(sessions.map((session) => session.id)), [sessions]);
  const sortedReferences = useMemo(() => sortReferencesForWord(references, activeSession?.id), [activeSession?.id, references]);
  const effectiveDictionary = useMemo(() => {
    const merged = new Map(BUNDLED_DICTIONARY);
    for (const [word, entry] of restoredDictionary) merged.set(word, entry);
    for (const [word, entry] of dictionary) merged.set(word, entry);
    for (const record of wordRecords) {
      if (!record.meaning.trim()) continue;
      const existing = merged.get(record.word);
      if (existing && existing.meaning.trim()) continue;
      merged.set(record.word, {
        hanzi: record.word,
        pinyin: record.pinyin,
        meaning: record.meaning,
        hoverCount: 0,
        lexicalStatus: record.lexicalStatus ?? 'provisional',
        lexicalSource: record.lexicalProvider ? { kind: 'llm', provider: record.lexicalProvider, model: record.lexicalModel } : undefined,
      });
    }
    return merged;
  }, [dictionary, restoredDictionary, wordRecords]);
  const lexiconPinyin = useMemo(() => {
    const entries = new Map<string, string>();
    const addReviewed = (source: DictionaryIndex) => {
      for (const [hanzi, entry] of source) {
        if (entry.lexicalStatus === 'reviewed' && entry.pinyin.trim()) entries.set(hanzi, entry.pinyin);
      }
    };
    addReviewed(BUNDLED_DICTIONARY);
    addReviewed(restoredDictionary);
    addReviewed(dictionary);
    return entries;
  }, [dictionary, restoredDictionary]);
  const wordModalCharacterMatches = useMemo(() => {
    if (!wordModalEntry) return [];
    return findCharacterMatches({
      word: wordModalEntry.hanzi,
      words: [...effectiveDictionary.keys(), ...savedWords],
      savedWords,
      limit: 8,
    });
  }, [effectiveDictionary, savedWords, wordModalEntry?.hanzi]);

  const activeSegment = activeSegmentIndex >= 0 ? parsed?.segments[activeSegmentIndex] : undefined;
  const hasUsableTranslation = Boolean(parsed?.segments.some((segment) => segment.translation?.trim()));
  const showBackupReminder = !backupReminderDismissed && backupReminderNeeded(backupStatus);
  const excerptSelectionWords = useMemo(() => {
    if (!parsed || excerptSelectionStart === null || excerptSelectionEnd === null) return [];
    const start = Math.min(excerptSelectionStart, excerptSelectionEnd);
    const end = Math.max(excerptSelectionStart, excerptSelectionEnd);
    return parsed.words.slice(start, end + 1);
  }, [excerptSelectionEnd, excerptSelectionStart, parsed]);
  const excerptSelectionText = useMemo(() => excerptSelectionWords.length ? buildWordRangeText(excerptSelectionWords, 0, excerptSelectionWords.length - 1) : '', [excerptSelectionWords]);
  const hudTimeline = useMemo(
    () => parsed ? buildHudTimeline(parsed.words, effectiveDictionary) : [],
    [effectiveDictionary, parsed],
  );

  renderedWordCountRef.current = renderedWordCount;
  transcriptWindowRef.current = transcriptWindow;
  karaokeConfigRef.current = { fontSize, fontFamily, showTones, screen };

  const applyActiveWordHighlight = useCallback((nextIndex: number) => {
    if (karaokeConfigRef.current.screen !== 'reader') return;
    const previous = wordRefs.current[previousActiveWordRef.current];
    const current = wordRefs.current[nextIndex];
    if (previous && previous !== current) previous.classList.remove('active');
    if (current && !current.classList.contains('active')) current.classList.add('active');
    previousActiveWordRef.current = nextIndex;
  }, []);

  const syncWindowForLine = useCallback((lineIndex: number) => {
    if (!playingRef.current || lineIndex < 0) return;
    const session = parsedTimelineRef.current;
    const metrics = transcriptMetricsRef.current;
    if (
      !session
      || !metrics
      || metrics.lineTops.length === 0
      || renderedWordCountRef.current < session.words.length
      || session.words.length < TRANSCRIPT_WINDOW_MIN_WORDS
    ) {
      return;
    }
    if (shouldReuseTranscriptWindow(transcriptWindowRef.current, lineIndex)) return;
    const nextWindow = buildTranscriptWindow(lineIndex, metrics);
    transcriptWindowRef.current = nextWindow;
    setTranscriptWindow(nextWindow);
  }, []);

  const syncWindowForActiveWord = useCallback((wordIndex: number) => {
    if (!playingRef.current || wordIndex < 0) return;
    const metrics = transcriptMetricsRef.current;
    if (!metrics || wordIndex >= metrics.lineForWord.length) return;
    syncWindowForLine(Math.max(0, metrics.lineForWord[wordIndex]));
  }, [syncWindowForLine]);

  const synchronizeKaraoke = useCallback((time: number) => {
    const currentParsed = parsedTimelineRef.current;
    const nextWordIndex = currentParsed ? findActiveIndex(currentParsed.words, time) : -1;
    if (nextWordIndex !== activeWordIndexRef.current) {
      activeWordIndexRef.current = nextWordIndex;
      applyActiveWordHighlight(nextWordIndex);
      syncWindowForActiveWord(nextWordIndex);
      if (
        currentParsed
        && nextWordIndex >= 0
        && nextWordIndex >= renderedWordCountRef.current - 100
        && renderedWordCountRef.current < currentParsed.words.length
      ) {
        const nextCount = Math.min(currentParsed.words.length, nextWordIndex + INITIAL_WORD_COUNT);
        renderedWordCountRef.current = nextCount;
        setRenderedWordCount(nextCount);
      }
    }

    const nextSegmentIndex = currentParsed ? findActiveIndex(currentParsed.segments, time) : -1;
    if (nextSegmentIndex !== activeSegmentIndexRef.current) {
      activeSegmentIndexRef.current = nextSegmentIndex;
      setActiveSegmentIndex(nextSegmentIndex);
    }

    const nextHudEntry = findHudEntry(hudTimelineRef.current, time);
    if (nextHudEntry?.key !== targetHudEntryRef.current?.key) {
      targetHudEntryRef.current = nextHudEntry;
      setTargetHudEntry(nextHudEntry);
    }
  }, [applyActiveWordHighlight, syncWindowForActiveWord]);

  useEffect(() => {
    parsedTimelineRef.current = parsed;
    hudTimelineRef.current = hudTimeline;
    synchronizeKaraoke(audioRef.current?.currentTime ?? currentTime);
  }, [currentTime, hudTimeline, parsed, synchronizeKaraoke]);

  const libraryTree = useMemo(() => buildLibraryTree(sessions, libraryRootName), [libraryRootName, sessions]);
  const currentFolder = useMemo(() => findLibraryFolder(libraryTree, treeCurrentPath) ?? libraryTree, [libraryTree, treeCurrentPath]);
  const breadcrumbs = useMemo(() => libraryBreadcrumbs(libraryTree, currentFolder.path), [currentFolder.path, libraryTree]);
  const searchResults = useMemo(() => (
    query.trim() ? searchLibraryTree(libraryTree, query) : null
  ), [libraryTree, query]);
  const pendingSession = useMemo(() => (
    pendingSessionId ? sessions.find((session) => session.id === pendingSessionId) ?? null : null
  ), [pendingSessionId, sessions]);

  const recentSessions = useMemo(() => {
    return getRecentSessions(libraryIdRef.current, sessions);
  }, [sessions, libraryOpen]);

  const favoriteSessionIds = useMemo(() => new Set(Object.keys(favoriteSessions)), [favoriteSessions]);
  const favoriteSessionList = useMemo(() => (
    sessions
      .filter((session) => Boolean(favoriteSessions[session.id]))
      .sort((left, right) => {
        const byDate = (favoriteSessions[right.id] ?? '').localeCompare(favoriteSessions[left.id] ?? '');
        return byDate || left.name.localeCompare(right.name, 'es', { sensitivity: 'base' });
      })
  ), [favoriteSessions, sessions]);

  const toggleSessionFavoriteState = useCallback((sessionId: string) => {
    setFavoriteSessions(toggleSessionFavorite(sessionId));
  }, []);

  useEffect(() => {
    const syncFavorites = () => setFavoriteSessions(getFavoriteSessions());
    window.addEventListener(FAVORITE_SESSIONS_CHANGED_EVENT, syncFavorites);
    return () => window.removeEventListener(FAVORITE_SESSIONS_CHANGED_EVENT, syncFavorites);
  }, []);

  const stopAnimation = useCallback(() => {
    if (animationRef.current !== null) cancelAnimationFrame(animationRef.current);
    animationRef.current = null;
  }, []);

  const stopTranscriptScroll = useCallback(() => {
    scrollFrameTimeRef.current = 0;
    scrollVelocityRef.current = 0;
    if (transcriptRef.current) scrollPositionRef.current = transcriptRef.current.scrollTop;
  }, []);

  const stepContinuousTranscriptScroll = useCallback((audioTime: number, now: number) => {
    const { fontSize: currentFontSize, fontFamily: currentFontFamily, showTones: currentShowTones, screen: currentScreen } = karaokeConfigRef.current;
    if (currentScreen !== 'reader' || document.hidden) {
      scrollFrameTimeRef.current = 0;
      scrollVelocityRef.current = 0;
      return;
    }
    const transcript = transcriptRef.current;
    const session = parsedTimelineRef.current;
    const metrics = transcriptMetricsRef.current;
    if (!transcript || !session || !metrics) return;
    if (
      metrics.fontSize !== currentFontSize
      || metrics.fontFamily !== currentFontFamily
      || metrics.showTones !== currentShowTones
      || metrics.lineTops.length === 0
    ) {
      return;
    }

    const viewportHeight = metrics.clientHeight;
    const maxScrollTop = Math.max(0, metrics.scrollHeight - viewportHeight);
    const positioned = continuousTimelineScrollTarget(metrics, audioTime, viewportHeight, maxScrollTop);
    if (positioned === null) return;

    const { target, lineIndex, lineHeight } = positioned;
    syncWindowForLine(lineIndex);

    const playbackRate = audioRef.current?.playbackRate || 1;
    const cruiseVelocity = estimateCruiseScrollVelocity(metrics, lineIndex, playbackRate);

    const index = activeWordIndexRef.current;
    const previousIndex = lastTrackedWordIndexRef.current;
    const wordJump = previousIndex < 0 || index < 0 ? 0 : Math.abs(index - previousIndex);
    const previousTime = lastTrackedAudioTimeRef.current;
    const timeJump = previousTime < 0 ? 0 : Math.abs(audioTime - previousTime);

    lastTrackedAudioTimeRef.current = audioTime;
    if (index >= 0) lastTrackedWordIndexRef.current = index;

    if (timeJump > 2.5 || wordJump > 24) {
      transcript.scrollTop = target;
      scrollPositionRef.current = transcript.scrollTop;
      scrollTargetRef.current = scrollPositionRef.current;
      scrollVelocityRef.current = cruiseVelocity;
      scrollFrameTimeRef.current = 0;
      return;
    }

    scrollTargetRef.current = target;
    if (scrollFrameTimeRef.current === 0) {
      scrollPositionRef.current = transcript.scrollTop;
      scrollVelocityRef.current = Math.abs(target - scrollPositionRef.current) <= lineHeight * 1.5 ? cruiseVelocity : 0;
    }
    const elapsed = scrollFrameTimeRef.current ? Math.min(50, now - scrollFrameTimeRef.current) : 16;
    scrollFrameTimeRef.current = now;

    const nextState = stepTeleprompterScroll(
      { position: scrollPositionRef.current, velocity: scrollVelocityRef.current },
      target,
      cruiseVelocity,
      lineHeight,
      elapsed,
      maxScrollTop,
    );
    scrollPositionRef.current = nextState.position;
    scrollVelocityRef.current = nextState.velocity;
    transcript.scrollTop = nextState.position;
  }, [syncWindowForLine]);

  const measureTranscriptLayout = useCallback(() => {
    const transcript = transcriptRef.current;
    const session = parsed;
    if (!transcript || !session || transcriptWindow) return;
    const count = Math.min(renderedWordCount, session.words.length);
    if (count <= 0) {
      transcriptMetricsRef.current = null;
      return;
    }
    const tops = new Int32Array(count);
    const heights = new Int32Array(count);
    const lineStarts: number[] = [];
    const lineEnds: number[] = [];
    const lineTops: number[] = [];
    const lineBottoms: number[] = [];
    const lineForWord = new Int32Array(count);
    let lineIndex = -1;
    let lineTop = 0;
    let contentTop = -1;
    let contentBottom = 0;

    for (let index = 0; index < count; index += 1) {
      const word = wordRefs.current[index];
      if (!word) {
        tops[index] = -1;
        heights[index] = 0;
        lineForWord[index] = Math.max(0, lineIndex);
        continue;
      }
      const top = word.offsetTop;
      const height = word.offsetHeight;
      tops[index] = top;
      heights[index] = height;
      if (contentTop < 0) contentTop = top;
      contentBottom = Math.max(contentBottom, top + height);
      if (!hasHanCharacter(session.words[index]?.text ?? '')) {
        lineForWord[index] = Math.max(0, lineIndex);
        continue;
      }
      if (lineIndex < 0 || Math.abs(top - lineTop) > 8) {
        if (lineIndex >= 0) lineEnds.push(index);
        lineIndex += 1;
        lineStarts.push(index);
        lineTops.push(top);
        lineBottoms.push(top + height);
        lineTop = top;
      } else {
        lineBottoms[lineIndex] = Math.max(lineBottoms[lineIndex], top + height);
      }
      lineForWord[index] = lineIndex;
    }
    if (lineIndex >= 0) lineEnds.push(count);
    const lineStartTimes = buildLineStartTimes(session.words, lineStarts, lineEnds);
    transcriptMetricsRef.current = {
      tops,
      heights,
      lineStarts,
      lineEnds,
      lineStartTimes,
      lineTops,
      lineBottoms,
      lineForWord,
      contentTop: Math.max(0, contentTop),
      contentBottom,
      clientHeight: transcript.clientHeight,
      scrollHeight: transcript.scrollHeight,
      fontSize,
      fontFamily,
      showTones,
    };
    setTranscriptMetricsVersion((value) => value + 1);
  }, [fontFamily, fontSize, parsed, renderedWordCount, showTones, transcriptWindow]);

  useEffect(() => {
    playingRef.current = playing;
  }, [playing]);

  useEffect(() => {
    transcriptMetricsRef.current = null;
    setTranscriptWindow(null);
  }, [fontFamily, fontSize, showTones]);

  useEffect(() => {
    const metrics = transcriptMetricsRef.current;
    const longEnough = parsed
      && renderedWordCount >= parsed.words.length
      && parsed.words.length >= TRANSCRIPT_WINDOW_MIN_WORDS;
    if (!metrics || metrics.lineTops.length === 0 || !longEnough) {
      if (transcriptWindow) setTranscriptWindow(null);
      return;
    }
    const wordIndex = activeWordIndexRef.current;
    const activeLine = wordIndex >= 0 && wordIndex < metrics.lineForWord.length
      ? Math.max(0, metrics.lineForWord[wordIndex])
      : -1;
    const anchorLine = playing && activeLine >= 0
      ? activeLine
      : lineIndexAtScroll(metrics, scrollPositionRef.current, metrics.clientHeight);
    setTranscriptWindow((current) => (
      shouldReuseTranscriptWindow(current, anchorLine) ? current : buildTranscriptWindow(anchorLine, metrics)
    ));
  }, [parsed, playing, renderedWordCount, transcriptMetricsVersion, transcriptWindow]);

  useLayoutEffect(() => {
    if (screen !== 'reader' || !parsed) return;
    const frame = window.requestAnimationFrame(measureTranscriptLayout);
    return () => window.cancelAnimationFrame(frame);
  }, [measureTranscriptLayout, parsed, screen]);

  useEffect(() => {
    if (screen !== 'reader') return;
    const transcript = transcriptRef.current;
    if (!transcript || typeof ResizeObserver === 'undefined') return;
    let frame = 0;
    const schedule = () => {
      if (frame) window.cancelAnimationFrame(frame);
      frame = window.requestAnimationFrame(measureTranscriptLayout);
    };
    const handleResize = () => {
      const width = transcript.clientWidth;
      if (Math.abs(width - lastTranscriptWidthRef.current) > 1) {
        lastTranscriptWidthRef.current = width;
        transcriptMetricsRef.current = null;
        setTranscriptWindow(null);
        schedule();
        return;
      }
      const metrics = transcriptMetricsRef.current;
      if (metrics) {
        metrics.clientHeight = transcript.clientHeight;
        metrics.scrollHeight = transcript.scrollHeight;
      }
    };
    lastTranscriptWidthRef.current = transcript.clientWidth;
    const observer = new ResizeObserver(handleResize);
    observer.observe(transcript);
    window.addEventListener('resize', handleResize);
    return () => {
      if (frame) window.cancelAnimationFrame(frame);
      observer.disconnect();
      window.removeEventListener('resize', handleResize);
    };
  }, [measureTranscriptLayout, screen]);

  useEffect(() => {
    if (screen !== 'reader') return;
    const transcript = transcriptRef.current;
    if (!transcript) return;
    let frame = 0;
    const updateWindowFromScroll = () => {
      frame = 0;
      if (playingRef.current) return;
      const metrics = transcriptMetricsRef.current;
      if (!metrics || metrics.lineTops.length === 0) return;
      const anchorLine = lineIndexAtScroll(metrics, transcript.scrollTop, transcript.clientHeight);
      setTranscriptWindow((current) => (
        shouldReuseTranscriptWindow(current, anchorLine) ? current : buildTranscriptWindow(anchorLine, metrics)
      ));
    };
    const handleScroll = () => {
      if (!playingRef.current) {
        scrollPositionRef.current = transcript.scrollTop;
        if (!frame) frame = window.requestAnimationFrame(updateWindowFromScroll);
      }
    };
    transcript.addEventListener('scroll', handleScroll, { passive: true });
    return () => {
      if (frame) window.cancelAnimationFrame(frame);
      transcript.removeEventListener('scroll', handleScroll);
    };
  }, [screen]);

  const startAnimation = useCallback(() => {
    stopAnimation();
    const tick = (now: number) => {
      const audio = audioRef.current;
      if (!audio || audio.paused) {
        animationRef.current = null;
        return;
      }
      const audioTime = audio.currentTime;
      if (now - lastClockUpdateRef.current >= KARAOKE_SAMPLE_INTERVAL_MS) {
        lastClockUpdateRef.current = now;
        synchronizeKaraoke(audioTime);
      }
      stepContinuousTranscriptScroll(audioTime, now);
      animationRef.current = window.requestAnimationFrame(tick);
    };
    animationRef.current = window.requestAnimationFrame(tick);
  }, [stepContinuousTranscriptScroll, stopAnimation, synchronizeKaraoke]);

  const persistCurrentProgress = useCallback(() => {
    const audio = audioRef.current;
    if (!activeSession || !audio || !Number.isFinite(audio.currentTime)) return;
    saveProgress(activeSession.id, {
      currentTime: audio.currentTime,
      duration: Number.isFinite(audio.duration) ? audio.duration : 0,
      completed: Number.isFinite(audio.duration) && audio.duration > 0 && audio.currentTime / audio.duration >= 0.95,
      lastOpenedAt: new Date().toISOString(),
    });
  }, [activeSession]);

  useEffect(() => {
    savePreferences({ speed, volume, fontSize, fontFamily, showSubtitles, showSavedWords, showTones, sessionListeningPreview, theme, effects, controlsMode, subtitleColor, subtitleFontSize });
    document.documentElement.dataset.theme = theme;
    document.documentElement.dataset.effects = effects;
    document.documentElement.dataset.subtitle = subtitleColor;
    const subtitleCss = subtitleFontCss(subtitleFontSize);
    if (subtitleCss) document.documentElement.style.setProperty('--subtitle-font-size', subtitleCss);
    else document.documentElement.style.removeProperty('--subtitle-font-size');
  }, [controlsMode, effects, fontFamily, fontSize, sessionListeningPreview, showSavedWords, showSubtitles, showTones, speed, theme, volume, subtitleColor, subtitleFontSize]);

  useEffect(() => {
    const refresh = () => setBackupStatus(getBackupStatus());
    const onVisibility = () => { if (document.visibilityState === 'visible') refresh(); };
    window.addEventListener('focus', refresh);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('focus', refresh);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, []);

  useEffect(() => {
    if (!aiSettingsOpen) setBackupStatus(getBackupStatus());
  }, [aiSettingsOpen]);

  const reloadAiSecrets = useCallback(async () => {
    setAiSecretsError('');
    try {
      const storage = aiSettings.credentialStorage;
      const secrets = await loadAiSecrets(storage);
      const savedAt = storage === 'device' ? await loadAiSecretsSavedAt() : null;
      setAiSecrets(secrets);
      setAiSecretsSavedAt(savedAt);
    } catch (reason) {
      setAiSecrets({ ...EMPTY_AI_SECRETS });
      setAiSecretsSavedAt(null);
      setAiSecretsError(reason instanceof Error ? reason.message : 'No se pudieron cargar las credenciales guardadas.');
    }
  }, [aiSettings.credentialStorage]);

  useEffect(() => {
    void reloadAiSecrets();
  }, [reloadAiSecrets]);

  const refreshTutorArtifacts = useCallback(async () => {
    try {
      const [records, keys] = await Promise.all([loadAllTutorExplanations(), loadTutorAudioKeys()]);
      setTutorWords(new Set(records.map((record) => record.targetWord)));
      setTutorAudioWords(new Set(records.filter((record) => record.hasAudio || keys.has(record.id)).map((record) => record.targetWord)));
    } catch (reason) {
      console.warn('[Mo Reader] No se pudieron preparar los marcadores del tutor.', reason);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    void migrateWordRecords()
      .then(getAllWordRecords)
      .then((records) => { if (!cancelled) setWordRecords(records); })
      .catch((reason: unknown) => console.warn('[Mo Reader] No se pudo preparar la colección de palabras.', reason));
    void refreshTutorArtifacts();
    return () => { cancelled = true; };
  }, [refreshTutorArtifacts]);

  useEffect(() => {
    let cancelled = false;
    void loadStoredBackupDictionary()
      .then((stored) => { if (!cancelled) setRestoredDictionary(stored); })
      .catch((reason: unknown) => console.warn('[Mo Reader] No se pudo cargar el diccionario del backup.', reason));
    return () => { cancelled = true; };
  }, []);

  useLayoutEffect(() => {
    const metrics = sessionLoadMetricsRef.current;
    if (!parsed || !metrics) return;
    requestAnimationFrame(() => {
      const committedAt = performance.now();
      console.info('[Mo Reader][session-load]', {
        session: metrics.name,
        words: metrics.words,
        readAndParseMs: Math.round(metrics.parsedAt - metrics.startedAt),
        reactCommitAndLayoutMs: Math.round(committedAt - metrics.parsedAt),
        totalToPaintMs: Math.round(committedAt - metrics.startedAt),
      });
      sessionLoadMetricsRef.current = null;
    });
  }, [parsed]);

  useEffect(() => {
    if (!parsed || renderedWordCount >= parsed.words.length) return;
    const append = () => setRenderedWordCount((current) => Math.min(parsed.words.length, current + INITIAL_WORD_COUNT));
    if ('requestIdleCallback' in window) {
      const identifier = window.requestIdleCallback(append, { timeout: 300 });
      return () => window.cancelIdleCallback(identifier);
    }
    const identifier = globalThis.setTimeout(append, 40);
    return () => globalThis.clearTimeout(identifier);
  }, [parsed, renderedWordCount]);

  useLayoutEffect(() => {
    if (screen !== 'reader') return;
    applyActiveWordHighlight(activeWordIndexRef.current);
  }, [applyActiveWordHighlight, screen, transcriptWindow]);

  useLayoutEffect(() => {
    if (screen !== 'reader' || !activeSession) return;
    const saved = readerPositionRef.current;
    const transcript = transcriptRef.current;
    if (!saved || saved.sessionId !== activeSession.id || !transcript) return;
    const restore = (finalize: boolean) => {
      const word = wordRefs.current[saved.activeWordIndex];
      transcript.scrollTop = word
        ? anchoredScrollTop(word.offsetTop, saved.wordViewportOffset, transcript.scrollHeight - transcript.clientHeight)
        : anchoredScrollTop(saved.scrollTop, 0, transcript.scrollHeight - transcript.clientHeight);
      scrollPositionRef.current = transcript.scrollTop;
      const metrics = transcriptMetricsRef.current;
      if (metrics) {
        setTranscriptWindow(buildTranscriptWindow(lineIndexAtScroll(metrics, transcript.scrollTop, transcript.clientHeight), metrics));
      }
      if (finalize && readerPositionRef.current === saved) readerPositionRef.current = null;
    };
    restore(false);
    const frame = window.requestAnimationFrame(() => restore(true));
    return () => window.cancelAnimationFrame(frame);
  }, [activeSession, renderedWordCount, screen]);

  useEffect(() => {
    if (targetHudEntry?.key === displayedHudEntry?.key) return;
    if (hudTransitionRef.current !== null) window.clearTimeout(hudTransitionRef.current);

    if (!displayedHudEntry) {
      setDisplayedHudEntry(targetHudEntry);
      setHudFading(false);
      return;
    }

    setHudFading(true);
    hudTransitionRef.current = window.setTimeout(() => {
      setDisplayedHudEntry(targetHudEntry);
      setHudFading(false);
      hudTransitionRef.current = null;
    }, 120);

    return () => {
      if (hudTransitionRef.current !== null) window.clearTimeout(hudTransitionRef.current);
    };
  }, [displayedHudEntry, targetHudEntry]);

  useEffect(() => {
    if (!('serviceWorker' in navigator)) return;
    let cancelled = false;
    const keepWaitingUpdateVisible = (registration?: ServiceWorkerRegistration) => {
      if (!cancelled && registration?.waiting) setUpdateRegistration(registration);
    };
    const refreshWaitingUpdate = () => {
      void navigator.serviceWorker.getRegistration().then(keepWaitingUpdateVisible).catch(() => undefined);
    };
    const onUpdate = (event: Event) => keepWaitingUpdateVisible((event as CustomEvent<ServiceWorkerRegistration>).detail);
    const onVisibilityChange = () => { if (document.visibilityState === 'visible') refreshWaitingUpdate(); };
    window.addEventListener('mo-reader:update-ready', onUpdate);
    window.addEventListener('pageshow', refreshWaitingUpdate);
    document.addEventListener('visibilitychange', onVisibilityChange);
    refreshWaitingUpdate();
    return () => {
      cancelled = true;
      window.removeEventListener('mo-reader:update-ready', onUpdate);
      window.removeEventListener('pageshow', refreshWaitingUpdate);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [activeSession?.id]);

  useEffect(() => {
    if (!('serviceWorker' in navigator)) return;
    // Solo recargamos cuando un service worker nuevo reemplaza a uno existente.
    // En la primera instalación no había controlador y no hay que recargar.
    const hadController = Boolean(navigator.serviceWorker.controller);
    let reloading = false;
    const reload = () => {
      if (reloading || !hadController) return;
      reloading = true;
      window.location.reload();
    };
    navigator.serviceWorker.addEventListener('controllerchange', reload);
    return () => navigator.serviceWorker.removeEventListener('controllerchange', reload);
  }, []);

  useEffect(() => {
    const audio = audioRef.current;
    if (screen !== 'reader' || !activeSession || !audio) return;
    configureMediaSession({
      title: activeSession.name,
      category: activeSession.category,
      audio,
      onSeekWords: (offset) => {
        if (!parsed?.words.length) return;
        const currentIndex = activeWordIndexRef.current;
        const base = currentIndex >= 0 ? currentIndex : 0;
        const target = Math.max(0, Math.min(parsed.words.length - 1, base + offset));
        audio.currentTime = parsed.words[target].start;
      },
    });
  }, [activeSession, parsed, screen]);

  useEffect(() => {
    const onVisibility = () => {
      const audio = audioRef.current;
      if (!audio) return;
      if (document.hidden) {
        stopAnimation();
        stopTranscriptScroll();
        persistCurrentProgress();
      } else {
        setCurrentTime(audio.currentTime);
        synchronizeKaraoke(audio.currentTime);
        if (!audio.paused) startAnimation();
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, [persistCurrentProgress, startAnimation, stopAnimation, stopTranscriptScroll, synchronizeKaraoke]);

  const stopReferencePlayback = useCallback(() => {
    referencePlaybackTokenRef.current += 1;
    const audio = referenceClipAudioRef.current;
    if (audio) {
      if (referenceClipListenerRef.current) audio.removeEventListener('timeupdate', referenceClipListenerRef.current);
      audio.pause();
      audio.removeAttribute('src');
      audio.load();
      referenceClipAudioRef.current = null;
    }
    referenceClipListenerRef.current = null;
    if (referenceClipSourceUrlRef.current) {
      URL.revokeObjectURL(referenceClipSourceUrlRef.current);
      referenceClipSourceUrlRef.current = null;
    }
    if (referenceClipTimerRef.current !== null) {
      window.clearTimeout(referenceClipTimerRef.current);
      referenceClipTimerRef.current = null;
    }
    const tts = referenceTtsAudioRef.current;
    if (tts) {
      tts.pause();
      tts.onended = null;
      tts.onerror = null;
      tts.removeAttribute('src');
      tts.load();
      referenceTtsAudioRef.current = null;
    }
    if (referenceTtsUrlRef.current) {
      URL.revokeObjectURL(referenceTtsUrlRef.current);
      referenceTtsUrlRef.current = null;
    }
    setPlayingReferenceId(null);
  }, []);

  const resetWordModal = useCallback(() => {
    referencesSearchAbortRef.current?.abort();
    referencesSearchAbortRef.current = null;
    referencesWordRef.current = null;
    stopReferencePlayback();
    wordModalHistoryRef.current = false;
    wordModalClosingRef.current = false;
    wordModalWordRef.current = null;
    wordModalStackRef.current = [];
    setWordModalTrail([]);
    setWordModalEntry(null);
  }, [stopReferencePlayback]);

  const closeWordModal = useCallback(() => {
    if (wordModalHistoryRef.current) {
      wordModalClosingRef.current = true;
      window.history.back();
    } else {
      resetWordModal();
    }
  }, [resetWordModal]);

  const stopTutorAudio = useCallback(() => {
    tutorAudioRef.current?.pause();
    tutorAudioRef.current = null;
    if (tutorAudioUrlRef.current) URL.revokeObjectURL(tutorAudioUrlRef.current);
    tutorAudioUrlRef.current = null;
    setTutorAudioStatus('idle');
  }, []);

  const stopInsightAudio = useCallback(() => {
    insightAudioRef.current?.pause();
    insightAudioRef.current = null;
    if (insightAudioUrlRef.current) URL.revokeObjectURL(insightAudioUrlRef.current);
    insightAudioUrlRef.current = null;
    setInsightAudioStatus('idle');
    setCollectionPlayingWord(null);
    collectionListAudioRef.current?.pause();
    collectionListAudioRef.current = null;
    if (collectionListAudioUrlRef.current) URL.revokeObjectURL(collectionListAudioUrlRef.current);
    collectionListAudioUrlRef.current = null;
    setCollectionAudio(null);
    stopTutorAudio();
  }, [stopTutorAudio]);

  const loadReferencesFor = useCallback(async (word: string) => {
    referencesSearchAbortRef.current?.abort();
    referencesSearchAbortRef.current = null;
    stopReferencePlayback();
    referencesWordRef.current = word;
    referencesSearchedWordRef.current = null;
    setReferences([]);
    setReferencesStatus('idle');
    setReferencesError('');
    setReferencesProgress(null);
    setReferencesLimitReached(false);
    setReferencesVisibleCount(20);
    setReferenceAudioStatus({});
    setReferenceAudioError('');
    try {
      const stored = await loadReferencesForWord(word);
      if (referencesWordRef.current !== word || referencesSearchedWordRef.current === word) return;
      setReferences(stored);
    } catch (reason) {
      if (referencesWordRef.current !== word) return;
      setReferencesStatus('error');
      setReferencesError(reason instanceof Error ? reason.message : 'No se pudieron cargar las oraciones guardadas.');
    }
  }, [stopReferencePlayback]);

  const runReferenceSearch = useCallback(async (word: string, safetyLimit?: number) => {
    const target = word.trim();
    if (!target) return;
    referencesSearchAbortRef.current?.abort();
    const controller = new AbortController();
    referencesSearchAbortRef.current = controller;
    referencesWordRef.current = target;
    referencesSearchedWordRef.current = target;
    setReferencesStatus('loading');
    setReferencesError('');
    setReferencesLimitReached(false);
    setReferencesProgress({ done: 0, total: sessions.length, references: references.length });
    try {
      const result = await searchSessionsForWord({
        word: target,
        sessions,
        libraryId: libraryIdRef.current,
        signal: controller.signal,
        currentSessionId: activeSession?.id,
        currentParsed: activeSession ? parsed : null,
        safetyLimit,
        onProgress: (progress) => {
          if (referencesWordRef.current !== target) return;
          setReferencesProgress({ done: progress.done, total: progress.total, references: progress.references });
        },
        onReferences: (batch) => {
          if (referencesWordRef.current !== target) return;
          setReferences((current) => mergeReferenceLists(current, batch));
        },
      });
      if (referencesWordRef.current !== target) return;
      setReferences((current) => mergeReferenceLists(current, result.references));
      setReferencesLimitReached(result.limitReached);
      if (result.errors.length > 0) {
        setReferencesStatus('error');
        setReferencesError(`${result.errors.length} ${result.errors.length === 1 ? 'sesión' : 'sesiones'} no se pudieron leer.`);
      } else {
        setReferencesStatus('idle');
      }
      void loadReferencedWords().then(setReferenceWords).catch(() => undefined);
    } catch (reason) {
      if (controller.signal.aborted || referencesWordRef.current !== target) return;
      setReferencesStatus('error');
      setReferencesError(reason instanceof Error ? reason.message : 'No se pudieron buscar oraciones.');
    } finally {
      if (referencesSearchAbortRef.current === controller) referencesSearchAbortRef.current = null;
    }
  }, [activeSession, parsed, references.length, sessions]);

  const requestReferences = useCallback((force = false) => {
    const entry = wordModalEntry;
    if (!entry) return;
    if (referencesStatus === 'loading') return;
    if (!force && referencesSearchedWordRef.current === entry.hanzi) return;
    if (!force) {
      const warning = referenceSearchWarning(entry.hanzi);
      if (warning && !window.confirm(warning)) return;
    }
    void runReferenceSearch(entry.hanzi);
  }, [referencesStatus, runReferenceSearch, wordModalEntry]);

  const continueReferences = useCallback(() => {
    const entry = wordModalEntry;
    if (!entry || referencesStatus === 'loading') return;
    void runReferenceSearch(entry.hanzi, references.length + 5_000);
  }, [references.length, referencesStatus, runReferenceSearch, wordModalEntry]);

  const showMoreReferences = useCallback(() => {
    setReferencesVisibleCount((count) => count + 20);
  }, []);

  const resetTutorState = useCallback(() => {
    setTutorRecord(null);
    setTutorStatus('idle');
    setTutorError('');
    setTutorAudioStatus('idle');
    setTutorAudioError('');
    setTutorSuggestions([]);
    stopTutorAudio();
  }, [stopTutorAudio]);

  const loadTutorFor = useCallback(async (word: string) => {
    resetTutorState();
    try {
      const records = await loadAllTutorExplanations();
      if (wordModalWordRef.current !== word) return;
      const latest = records.filter((record) => record.targetWord === word).sort((left, right) => right.generatedAt.localeCompare(left.generatedAt))[0] ?? null;
      setTutorRecord(latest);
      const wordRecord = wordRecords.find((item) => item.word === word);
      setTutorSuggestions(wordRecord?.relatedWords?.map((relation) => relation.word) ?? []);
    } catch (reason) {
      console.warn('[Mo Reader] No se pudieron cargar las explicaciones del tutor.', reason);
    }
  }, [resetTutorState, wordRecords]);

  const setWordModalStack = useCallback((next: readonly string[]) => {
    wordModalStackRef.current = [...next];
    setWordModalTrail([...next]);
  }, []);

  const resolveWordEntry = useCallback((word: string): DictionaryEntry => {
    const clean = word.trim();
    return effectiveDictionary.get(clean) ?? { hanzi: clean, pinyin: '', meaning: '', hoverCount: 0, lexicalStatus: 'provisional' as const };
  }, [effectiveDictionary]);

  const presentWordModal = useCallback((
    entry: DictionaryEntry,
    mode: 'replace' | 'push' | 'none',
    context = '',
  ) => {
    stopInsightAudio();
    wordModalWordRef.current = entry.hanzi;
    wordModalContextRef.current = context;
    if (mode === 'replace') setWordModalStack([entry.hanzi]);
    else if (mode === 'push') setWordModalStack(pushWordModalStack(wordModalStackRef.current, entry.hanzi));
    setWordModalEntry(entry);
    setWordModalInsight(null);
    setLexicalStatus('idle');
    setLexicalError('');
    setInsightStatus('idle');
    setInsightError('');
    setInsightAudioError('');
    void loadReferencesFor(entry.hanzi);
    void loadTutorFor(entry.hanzi);
    void loadWordInsight(entry.hanzi).then((insight) => {
      if (wordModalWordRef.current !== entry.hanzi) return;
      setWordModalInsight(insight);
      if (insight?.pinyin.trim() && !entry.pinyin.trim()) {
        setWordModalEntry((current) => current && current.hanzi === entry.hanzi && !current.pinyin.trim() ? { ...current, pinyin: insight.pinyin } : current);
      }
    }).catch(() => undefined);
  }, [loadReferencesFor, loadTutorFor, setWordModalStack, stopInsightAudio]);

  const openRelatedWordModal = useCallback((word: string) => {
    const target = word.trim();
    if (!target || target === wordModalWordRef.current) return;
    presentWordModal(resolveWordEntry(target), 'push');
  }, [presentWordModal, resolveWordEntry]);

  const goToWordModalTrail = useCallback((index: number) => {
    const stack = wordModalStackRef.current;
    if (index < 0 || index >= stack.length - 1) return;
    const next = stack.slice(0, index + 1);
    setWordModalStack(next);
    presentWordModal(resolveWordEntry(next[index]), 'none');
  }, [presentWordModal, resolveWordEntry, setWordModalStack]);

  const playTutorAudio = useCallback(async (blob: Blob) => {
    stopInsightAudio();
    audioRef.current?.pause();
    const url = URL.createObjectURL(blob);
    tutorAudioUrlRef.current = url;
    const audio = new Audio(url);
    tutorAudioRef.current = audio;
    audio.onended = () => setTutorAudioStatus('idle');
    audio.onerror = () => { setTutorAudioStatus('error'); setTutorAudioError('No se pudo reproducir el audio del tutor.'); };
    await audio.play();
    setTutorAudioStatus('playing');
  }, [stopInsightAudio]);

  const generateCurrentTutor = useCallback(async (comparisonWords: string[], question: string) => {
    const entry = wordModalEntry;
    if (!entry || tutorStatus === 'loading') return;
    if (!aiSecrets.openRouterApiKey.trim()) {
      setTutorStatus('error');
      setTutorError('Configura la API key de OpenRouter en IA y voz.');
      return;
    }
    const comparisons = comparisonWords.length ? comparisonWords : (tutorRecord?.comparisonWords ?? []);
    setTutorStatus('loading');
    setTutorError('');
    try {
      const record = await generateTutorExplanation(entry.hanzi, entry.pinyin, comparisons, question.trim() || undefined, aiSettings, aiSecrets.openRouterApiKey);
      await saveTutorExplanation(record);
      if (wordModalWordRef.current !== entry.hanzi) return;
      setTutorRecord(record);
      setTutorWords((current) => new Set(current).add(entry.hanzi));
      setTutorStatus('idle');
    } catch (reason) {
      if (wordModalWordRef.current !== entry.hanzi) return;
      setTutorStatus('error');
      setTutorError(reason instanceof Error ? reason.message : 'No se pudo generar la explicación del tutor.');
    }
  }, [aiSecrets.openRouterApiKey, aiSettings, tutorRecord, tutorStatus, wordModalEntry]);

  const handleTutorAudio = useCallback(async () => {
    const record = tutorRecord;
    if (!record || tutorAudioStatus === 'loading') return;
    if (tutorAudioStatus === 'playing') { stopTutorAudio(); return; }
    setTutorAudioStatus('loading');
    setTutorAudioError('');
    try {
      let blob = record.hasAudio ? await loadTutorAudio(record.id) : null;
      if (!blob) {
        if (!canSynthesizeWithFallback(aiSettings, aiSecrets)) throw new Error('Configura una voz (ElevenLabs o Azure) o sube tu propio audio.');
        const generated = await synthesizeTutorAudio(buildTutorSpeechText(record), aiSettings, aiSecrets);
        blob = generated.audio;
        await saveTutorAudio({ version: 1, key: record.id, audio: generated.audio, mimeType: generated.mimeType, durationSeconds: generated.durationSeconds, source: generated.source, voice: generated.voice, generatedAt: new Date().toISOString() });
        setTutorAudioWords((current) => new Set(current).add(record.targetWord));
        if (wordModalWordRef.current === record.targetWord) setTutorRecord((current) => current && current.id === record.id ? { ...current, hasAudio: true, audioKey: record.id } : current);
      }
      setTutorAudioStatus('idle');
      await playTutorAudio(blob);
    } catch (reason) {
      setTutorAudioStatus('error');
      setTutorAudioError(reason instanceof Error ? reason.message : 'No se pudo preparar el audio del tutor.');
    }
  }, [aiSecrets, aiSettings, playTutorAudio, stopTutorAudio, tutorAudioStatus, tutorRecord]);

  const importTutorAudio = useCallback(async (file: File) => {
    const record = tutorRecord;
    if (!record) return;
    setTutorAudioStatus('loading');
    setTutorAudioError('');
    try {
      const result = await acceptExternalTutorAudio(file);
      await saveTutorAudio({ version: 1, key: record.id, audio: result.audio, mimeType: result.mimeType, durationSeconds: result.durationSeconds, source: 'external', generatedAt: new Date().toISOString() });
      setTutorAudioWords((current) => new Set(current).add(record.targetWord));
      if (wordModalWordRef.current === record.targetWord) setTutorRecord((current) => current && current.id === record.id ? { ...current, hasAudio: true, audioKey: record.id } : current);
      setTutorAudioStatus('idle');
      await playTutorAudio(result.audio);
    } catch (reason) {
      setTutorAudioStatus('error');
      setTutorAudioError(reason instanceof Error ? reason.message : 'No se pudo importar el audio.');
    }
  }, [playTutorAudio, tutorRecord]);

  const toggleCurrentTutorFavorite = useCallback(async () => {
    const record = tutorRecord;
    if (!record) return;
    const next = { ...record, favorite: !record.favorite };
    try { await saveTutorExplanation(next); setTutorRecord(next); }
    catch (reason) { setTutorAudioError(reason instanceof Error ? reason.message : 'No se pudo actualizar el favorito del tutor.'); }
  }, [tutorRecord]);

  const refreshWordRecords = useCallback(async () => {
    setWordRecordsLoading(true);
    try { setWordRecords(await getAllWordRecords()); }
    finally { setWordRecordsLoading(false); }
  }, []);

  const refreshSrsCards = useCallback(async () => {
    setSrsLoading(true);
    try { setSrsCards(await getAllSrsCards()); }
    finally { setSrsLoading(false); }
  }, []);

  const captureReaderPosition = useCallback(() => {
    const transcript = transcriptRef.current;
    if (!transcript || !activeSession) return;
    const wordIndex = activeWordIndexRef.current;
    const word = wordRefs.current[wordIndex];
    const rawOffset = word ? word.offsetTop - transcript.scrollTop : transcript.clientHeight / 2;
    const wordViewportOffset = rawOffset >= 0 && rawOffset <= transcript.clientHeight
      ? rawOffset
      : Math.max(0, (transcript.clientHeight - (word?.offsetHeight ?? 0)) / 2);
    readerPositionRef.current = { sessionId: activeSession.id, activeWordIndex: wordIndex, wordViewportOffset, scrollTop: transcript.scrollTop };
  }, [activeSession]);

  const openWordCollection = useCallback(() => {
    captureReaderPosition();
    audioRef.current?.pause();
    stopInsightAudio();
    setLibraryOpen(false);
    window.history.pushState({ moReaderWordCollection: true }, '');
    collectionHistoryRef.current = true;
    setScreen('words');
    void Promise.all([migrateWordRecords().then(refreshWordRecords), refreshSrsCards()]).catch((reason: unknown) => {
      console.warn('[Mo Reader] No se pudo abrir la colección.', reason);
      setWordRecordsLoading(false);
    });
    void Promise.all([loadAllCollocationSets(), loadCollocationAudioKeys(), loadReferencedWords()]).then(([sets, keys, referenced]) => {
      const audioWords = new Set<string>();
      for (const set of sets) if (set.items.some((item) => keys.has(item.id))) audioWords.add(set.word);
      setCollocationAudioWords(audioWords);
      setReferenceWords(referenced);
    }).catch(() => undefined);
    void refreshTutorArtifacts();
  }, [captureReaderPosition, refreshSrsCards, refreshWordRecords, refreshTutorArtifacts, stopInsightAudio]);

  const closeWordCollection = useCallback(() => {
    if (collectionHistoryRef.current) window.history.back();
    else setScreen('reader');
  }, []);

  const openReview = useCallback(() => {
    captureReaderPosition();
    audioRef.current?.pause();
    stopInsightAudio();
    setLibraryOpen(false);
    window.history.pushState({ moReaderReview: true }, '');
    reviewHistoryRef.current = true;
    setScreen('review');
    void Promise.all([migrateWordRecords().then(refreshWordRecords), refreshSrsCards()]).catch((reason: unknown) => {
      console.warn('[Mo Reader] No se pudo abrir el repaso.', reason);
      setSrsLoading(false);
    });
  }, [captureReaderPosition, refreshSrsCards, refreshWordRecords, stopInsightAudio]);

  const closeReview = useCallback(() => {
    if (reviewHistoryRef.current) window.history.back();
    else setScreen('reader');
  }, []);

  const openInteract = useCallback(() => {
    captureReaderPosition();
    audioRef.current?.pause();
    stopInsightAudio();
    setLibraryOpen(false);
    window.history.pushState({ moReaderInteract: true }, '');
    interactHistoryRef.current = true;
    setScreen('interact');
  }, [captureReaderPosition, stopInsightAudio]);

  const closeInteract = useCallback(() => {
    if (interactHistoryRef.current) window.history.back();
    else setScreen('reader');
  }, []);

  useEffect(() => {
    if (screen !== 'words') return;
    const onPopState = () => {
      if (wordModalHistoryRef.current) return;
      collectionHistoryRef.current = false;
      stopInsightAudio();
      setScreen('reader');
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, [screen, stopInsightAudio]);

  useEffect(() => {
    if (screen !== 'review') return;
    const onPopState = () => {
      reviewHistoryRef.current = false;
      stopInsightAudio();
      setScreen('reader');
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, [screen, stopInsightAudio]);

  useEffect(() => {
    if (screen !== 'interact') return;
    const onPopState = () => {
      if (wordModalHistoryRef.current) return;
      interactHistoryRef.current = false;
      stopInsightAudio();
      setScreen('reader');
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, [screen, stopInsightAudio]);

  const wordModalOpen = wordModalEntry !== null;
  useEffect(() => {
    if (!wordModalOpen) return;
    // Una sola entrada de historial por apertura. Los saltos entre palabras se
    // resuelven con la pila interna, no empujando el historial del navegador.
    if (!wordModalHistoryRef.current) {
      window.history.pushState({ moReaderWordModal: true }, '');
      wordModalHistoryRef.current = true;
    }

    const onPopState = () => {
      if (wordModalClosingRef.current) {
        resetWordModal();
        return;
      }
      const stack = wordModalStackRef.current;
      const { previous, stack: next } = popWordModalStack(stack);
      if (previous) {
        setWordModalStack(next);
        presentWordModal(resolveWordEntry(previous), 'none');
        // El «atrás» consumió la entrada que protegía el modal. Volvemos a
        // colocar una para que el siguiente atrás siga siendo nuestro.
        window.history.pushState({ moReaderWordModal: true }, '');
        return;
      }
      resetWordModal();
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') closeWordModal();
    };
    window.addEventListener('popstate', onPopState);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('popstate', onPopState);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [closeWordModal, presentWordModal, resetWordModal, resolveWordEntry, setWordModalStack, wordModalOpen]);

  useEffect(() => () => {
    stopAnimation();
    stopTranscriptScroll();
    if (saveTimerRef.current !== null) window.clearTimeout(saveTimerRef.current);
    if (sleepTimerRef.current !== null) window.clearTimeout(sleepTimerRef.current);
    if (hudTransitionRef.current !== null) window.clearTimeout(hudTransitionRef.current);
    if (objectUrlRef.current) URL.revokeObjectURL(objectUrlRef.current);
    if (tapTimerRef.current !== null) window.clearTimeout(tapTimerRef.current);
    if (pressGestureRef.current) window.clearTimeout(pressGestureRef.current.timer);
    insightAudioRef.current?.pause();
    if (insightAudioUrlRef.current) URL.revokeObjectURL(insightAudioUrlRef.current);
    referencesSearchAbortRef.current?.abort();
    stopReferencePlayback();
    tutorAudioRef.current?.pause();
    if (tutorAudioUrlRef.current) URL.revokeObjectURL(tutorAudioUrlRef.current);
    collectionListAudioRef.current?.pause();
    if (collectionListAudioUrlRef.current) URL.revokeObjectURL(collectionListAudioUrlRef.current);
  }, [stopAnimation, stopReferencePlayback, stopTranscriptScroll]);

  useEffect(() => {
    if (!wordModalEntry) stopInsightAudio();
  }, [stopInsightAudio, wordModalEntry]);

  useEffect(() => {
    let cancelled = false;
    const safeMode = new URLSearchParams(window.location.search).get('safe') === '1';
    void (async () => {
      try {
        if (safeMode) {
          await withTimeout(clearLibraryPointers(), 2_500).catch((reason: unknown) => {
            console.warn('[Mo Reader] No se pudieron borrar los punteros de biblioteca en modo seguro.', reason);
          });
          await withTimeout(clearLibraryCatalog(), 2_500).catch((reason: unknown) => {
            console.warn('[Mo Reader] No se pudo olvidar la biblioteca recordada en modo seguro.', reason);
          });
          if (cancelled) return;
          storedDirectoryRef.current = null;
          clearLibraryNavigation(libraryIdRef.current);
          libraryIdRef.current = 'files:default';
          setSessions([]);
          setLibraryRootName('');
          setTreeCurrentPath('');
          setExpandedFolders(new Set());
          setPendingSessionId(null);
          setNeedsLibraryPermission(true);
          setLibraryNotice('Modo seguro: se ignoró la biblioteca guardada. Elegí la carpeta para volver a conectar.');
          return;
        }

        let catalog = initialCatalog;
        if (!catalog) {
          catalog = await withTimeout(loadLibraryCatalog(), 1_500).catch(() => null);
          if (cancelled) return;
          if (catalog) {
            const cachedSessions = catalogToSessions(catalog, () => storedDirectoryRef.current);
            setSessions(cachedSessions);
            libraryIdRef.current = catalog.libraryId;
            applyLibraryNavigation(cachedSessions, catalog.libraryId, catalog.libraryName);
          }
        }

        const catalogSessionList = catalog
          ? catalogToSessions(catalog, () => storedDirectoryRef.current)
          : [];
        const lastCatalogSessionId = catalogSessionList.find((session) => session.id === getLastSessionId())?.id ?? null;
        setPendingSessionId(lastCatalogSessionId);

        let handle: Awaited<ReturnType<typeof loadDirectoryHandle>> = null;
        try {
          handle = await withTimeout(loadDirectoryHandle(), 2_500, 'La biblioteca guardada no respondió.');
        } catch (reason) {
          if (cancelled) return;
          console.warn('[Mo Reader] No se pudo recuperar el handle guardado; se descarta.', reason);
          await withTimeout(clearLibraryPointers(), 2_500).catch(() => undefined);
          storedDirectoryRef.current = null;
          setNeedsLibraryPermission(true);
          setLibraryNotice(catalog ? '' : 'Chrome no pudo reabrir la biblioteca guardada. Elegí la carpeta de nuevo.');
          return;
        }
        if (cancelled) return;
        if (!handle) {
          if (catalog) {
            setNeedsLibraryPermission(true);
            setLibraryNotice('');
          }
          return;
        }

        storedDirectoryRef.current = handle;
        if (catalog && catalog.libraryName !== handle.name) {
          // El handle guardado apunta a otra biblioteca: no mezclar la lista
          // recordada con la carpeta actual.
          catalog = null;
          setSessions([]);
          setLibraryRootName(handle.name);
          setTreeCurrentPath('');
          setExpandedFolders(new Set());
          setPendingSessionId(null);
        }

        const permission = await directoryPermissionStatus(handle, 2_000);
        if (cancelled) return;
        if (permission === 'prompt') {
          setNeedsLibraryPermission(true);
          setLibraryNotice('');
          return;
        }
        if (permission === 'denied' || permission === 'timeout') {
          storedDirectoryRef.current = null;
          await withTimeout(clearLibraryPointers(), 2_500).catch(() => undefined);
          if (cancelled) return;
          setNeedsLibraryPermission(true);
          setLibraryNotice(catalog ? '' : 'El acceso guardado a la biblioteca ya no es válido. Elegí la carpeta de nuevo.');
          return;
        }

        if (catalog) {
          // Caché: no se recorre nada al abrir. El recorrido completo queda
          // reservado a “Releer carpeta actual” o a elegir otra biblioteca.
          const cachedSessions = catalogToSessions(catalog, () => storedDirectoryRef.current);
          applyLibraryNavigation(cachedSessions, catalog.libraryId, catalog.libraryName);
          const lastSession = cachedSessions.find((session) => session.id === getLastSessionId());
          setPendingSessionId(null);
          if (lastSession) await loadSession(lastSession, false);
          return;
        }

        const restored = await loadLibraryFromHandle(handle, { persist: false });
        if (cancelled) return;
        const lastSession = restored.find((session) => session.id === getLastSessionId());
        if (lastSession) await loadSession(lastSession, false);
      } catch (reason) {
        if (!cancelled) setError(reason instanceof Error ? reason.message : 'No se pudo restaurar la biblioteca.');
      } finally {
        if (!cancelled) {
          setLoading('');
          setLibraryProgress(null);
        }
      }
    })();
    return () => { cancelled = true; };
  }, []);

  function setSleepTimer(minutes: number) {
    if (sleepTimerRef.current !== null) window.clearTimeout(sleepTimerRef.current);
    sleepTimerRef.current = null;
    setSleepMinutes(minutes);
    if (minutes <= 0) return;
    sleepTimerRef.current = window.setTimeout(() => {
      audioRef.current?.pause();
      persistCurrentProgress();
      setSleepMinutes(0);
      sleepTimerRef.current = null;
    }, minutes * 60_000);
  }

  async function indexLibraryEntries(files: readonly LibraryFile[], selectedLibraryId?: string): Promise<ReaderSession[]> {
    sessionLoadRequestRef.current += 1;
    const startedAt = performance.now();
    setLoading('Analizando biblioteca…');
    setError('');
    try {
      libraryIdRef.current = selectedLibraryId ?? getLibraryId(undefined, files);
      const result = scanLibraryFiles(files);
      setSessions(result.sessions);
      result.issues.forEach((issue) => console.warn('[Mo Reader] Problema de biblioteca:', issue.message, issue.folderPath));
      const seenSessionIds = new Set<string>();
      const duplicateSessionIds = new Set<string>();
      for (const session of result.sessions) {
        if (seenSessionIds.has(session.id)) duplicateSessionIds.add(session.id);
        seenSessionIds.add(session.id);
      }
      if (duplicateSessionIds.size) {
        console.warn('[Mo Reader] Sesiones duplicadas:', [...duplicateSessionIds]);
        setLibraryNotice(`Hay ${duplicateSessionIds.size} sesión(es) con la misma ruta y nombre. Cambiá uno de los nombres para que el progreso no se mezcle.`);
      }
      const mergedDictionary: DictionaryIndex = new Map();
      for (const dictionaryFile of result.dictionaries) {
        try {
          const materialized = await materializeLibraryFile(dictionaryFile);
          const text = await withTimeout(materialized.file.text(), 20_000, `La lectura de ${dictionaryFile.path} no respondió.`);
          const parsedDictionary = parseDictionaryText(text);
          for (const [word, entry] of parsedDictionary) mergedDictionary.set(word, entry);
        } catch {
          console.warn('[Mo Reader] No se pudo leer el léxico:', dictionaryFile.path);
        }
      }
      setDictionary(mergedDictionary);
      if (result.sessions.length === 0) setError('No se encontraron parejas válidas de audio y JSON.');
      console.info(`[Mo Reader] Biblioteca indexada: ${result.sessions.length} sesiones en ${Math.round(performance.now() - startedAt)} ms.`);
      return result.sessions;
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'No se pudo analizar la biblioteca.');
      return [];
    } finally {
      setLoading('');
    }
  }

  async function indexFiles(files: ReturnType<typeof filesFromInput>, selectedLibraryId?: string): Promise<ReaderSession[]> {
    const restored = await indexLibraryEntries(files, selectedLibraryId);
    applyLibraryNavigation(restored, libraryIdRef.current);
    return restored;
  }

  async function indexReferences(references: readonly LibraryFileHandleReference[], selectedLibraryId?: string): Promise<ReaderSession[]> {
    const restored = await indexLibraryEntries(libraryFilesFromHandleReferences(references), selectedLibraryId);
    applyLibraryNavigation(restored, libraryIdRef.current);
    return restored;
  }

  function persistLibraryNavigation(currentPath: string, expanded: Set<string>): void {
    saveLibraryNavigation(libraryIdRef.current, { currentPath, expanded: [...expanded] });
  }

  function applyLibraryNavigation(
    nextSessions: readonly ReaderSession[],
    libraryId: string,
    fallbackRootName = '',
  ): void {
    const rootName = inferLibraryRootName(nextSessions) || fallbackRootName;
    setLibraryRootName(rootName);
    const tree = buildLibraryTree(nextSessions, rootName);
    const folderPaths = new Set(collectLibraryFolderPaths(tree));
    const saved = loadLibraryNavigation(libraryId);
    const savedPath = saved?.currentPath ?? '';
    const currentPath = folderPaths.has(savedPath) ? savedPath : nearestExistingFolderPath(tree, savedPath);
    const expanded = new Set((saved?.expanded ?? []).filter((path) => folderPaths.has(path)));
    for (const crumb of libraryBreadcrumbs(tree, currentPath)) expanded.add(crumb.path);
    setTreeCurrentPath(currentPath);
    setExpandedFolders(expanded);
  }

  function enterLibraryFolder(path: string): void {
    const nextExpanded = new Set(expandedFolders);
    for (const crumb of libraryBreadcrumbs(libraryTree, path)) nextExpanded.add(crumb.path);
    nextExpanded.add(path);
    setQuery('');
    setTreeCurrentPath(path);
    setExpandedFolders(nextExpanded);
    persistLibraryNavigation(path, nextExpanded);
  }

  function toggleLibraryFolder(path: string): void {
    const nextExpanded = new Set(expandedFolders);
    if (nextExpanded.has(path)) nextExpanded.delete(path);
    else nextExpanded.add(path);
    setExpandedFolders(nextExpanded);
    persistLibraryNavigation(treeCurrentPath, nextExpanded);
  }

  function goBackLibraryFolder(): void {
    const parent = currentFolder.path.includes('/')
      ? currentFolder.path.slice(0, currentFolder.path.lastIndexOf('/'))
      : '';
    setTreeCurrentPath(parent);
    persistLibraryNavigation(parent, expandedFolders);
  }

  function goToLibraryCrumb(path: string): void {
    setTreeCurrentPath(path);
    persistLibraryNavigation(path, expandedFolders);
  }

  function rememberLibraryCatalog(
    handle: FileSystemDirectoryHandleLike,
    restored: readonly ReaderSession[],
    references: readonly LibraryFileHandleReference[],
  ): void {
    void withTimeout(saveLibraryCatalog({
      libraryName: handle.name,
      libraryId: libraryIdRef.current,
      sessions: restored,
      paths: references.map((entry) => entry.path),
    }), 2_500).catch((reason: unknown) => {
      console.warn('[Mo Reader] No se pudo recordar la lista de la biblioteca.', reason);
    });
  }

  async function resolveSessionFolderHandle(
    root: FileSystemDirectoryHandleLike,
    folderPath: string,
  ): Promise<FileSystemDirectoryHandleLike | null> {
    const normalized = normalizeLibraryPath(folderPath);
    const existing = directoryHandlesRef.current.get(normalized);
    if (existing) return existing;
    try {
      const walk = await walkDirectoryReport(root);
      directoryHandlesRef.current = new Map(
        walk.directories.map((entry) => [normalizeLibraryPath(entry.path), entry.handle]),
      );
      return directoryHandlesRef.current.get(normalized) ?? null;
    } catch (reason) {
      console.warn('[Mo Reader] No se pudo preparar el handle de la carpeta de la sesión.', reason);
      return null;
    }
  }

  async function walkLibrary(handle: FileSystemDirectoryHandleLike) {
    setLibraryProgress({ directories: 0, files: 0, path: handle.name });
    let lastUpdate = 0;
    return walkDirectoryReport(handle, {
      stepTimeoutMs: 4_000,
      onProgress: (progress) => {
        const now = performance.now();
        if (now - lastUpdate < 120 && progress.files > 0) return;
        lastUpdate = now;
        setLibraryProgress(progress);
      },
      onIssue: (issue) => console.warn('[Mo Reader] Carpeta omitida:', issue.path, issue.message),
    });
  }

  async function loadLibraryFromHandle(
    handle: FileSystemDirectoryHandleLike,
    options: { persist?: boolean } = {},
  ): Promise<ReaderSession[]> {
    const startedAt = performance.now();
    setLoading('Recorriendo la carpeta…');
    setError('');
    setLibraryNotice('');
    const report = await walkLibrary(handle);
    setLibraryProgress(null);
    if (report.rootFailed) {
      directoryHandlesRef.current.clear();
    } else {
      directoryHandlesRef.current = new Map(
        report.directories.map((entry) => [normalizeLibraryPath(entry.path), entry.handle]),
      );
    }

    if (report.rootFailed) {
      // El handle raíz no respondió. Se descarta solo el puntero de biblioteca
      // para que el próximo intento use una carpeta recién elegida.
      storedDirectoryRef.current = null;
      setNeedsLibraryPermission(true);
      await withTimeout(clearLibraryPointers(), 2_500).catch(() => undefined);
      throw new Error('Chrome no pudo leer la carpeta. Puede ser un permiso dañado por una actualización del navegador. Pulsá “Reiniciar conexión” y elegí la carpeta de nuevo.');
    }

    // La biblioteca se releyó: los archivos pueden haber cambiado. El índice
    // de oraciones es una caché descartable; se invalida antes de reindexar.
    await withTimeout(clearSessionSentenceIndexes(), 2_500).catch((reason: unknown) => {
      console.warn('[Mo Reader] No se pudieron invalidar los índices de oraciones.', reason);
    });

    const restored = await indexReferences(report.entries, getLibraryId(handle.name, report.entries));
    rememberLibraryCatalog(handle, restored, report.entries);
    if (report.issues.length) {
      const skipped = report.issues.length === 1 ? 'una carpeta' : `${report.issues.length} carpetas`;
      setLibraryNotice(`Se omitieron ${skipped} que no respondieron; el resto de la biblioteca se cargó igual.`);
    }

    if (options.persist !== false) {
      const [handleResult, pathsResult] = await Promise.allSettled([
        withTimeout(saveDirectoryHandle(handle), 2_500),
        withTimeout(saveLibraryPaths(handle, report.entries.map((entry) => entry.path)), 2_500),
      ]);
      if (handleResult.status === 'rejected' || pathsResult.status === 'rejected') {
        console.warn('[Mo Reader] La biblioteca funciona, pero no se pudo recordar la carpeta.', handleResult, pathsResult);
        setLibraryNotice('La biblioteca funciona, pero este equipo no podrá recordar la carpeta al reabrir. Podés reconectarla cuando haga falta.');
      }
    }

    console.info(`[Mo Reader] Biblioteca indexada desde el handle nuevo: ${restored.length} sesiones en ${Math.round(performance.now() - startedAt)} ms.`);
    return restored;
  }

  async function persistLibraryReferences(handle: FileSystemDirectoryHandleLike, references: readonly LibraryFileHandleReference[]): Promise<void> {
    try {
      await withTimeout(saveLibraryPaths(handle, references.map((entry) => entry.path)), 2_500);
    } catch (reason) {
      console.warn('[Mo Reader] No se pudo guardar el índice de rutas.', reason);
      setLibraryNotice('La biblioteca funciona, pero este equipo no podrá recordar la carpeta al reabrir.');
    }
  }

  async function chooseDirectory(openSessionId?: string) {
    if (!supportsDirectoryPicker()) {
      if (!window.isSecureContext) {
        setLibraryNotice('Esta página se abrió desde una dirección no segura. El selector de carpetas solo funciona en localhost o HTTPS. Abrí la app desde http://localhost:PUERTO.');
      } else if (/Android/i.test(navigator.userAgent)) {
        setLibraryNotice('Este Chrome no permite elegir carpetas. Actualizalo a la versión 132 o superior.');
      }
      fallbackDirectoryInput.current?.click();
      return;
    }
    try {
      const startedAt = performance.now();
      setLoading('Leyendo carpeta…');
      setLibraryProgress(null);
      setLibraryNotice('');
      setError('');
      const handle = await pickDirectoryHandle();
      storedDirectoryRef.current = handle;
      setNeedsLibraryPermission(false);
      const cachedTarget = openSessionId
        ? sessions.find((session) => session.id === openSessionId) ?? null
        : null;
      if (cachedTarget && handle.name.toLocaleLowerCase() === libraryRootName.toLocaleLowerCase()) {
        // La carpeta elegida es la misma biblioteca: abrir desde el catálogo
        // evita recorrer todas las carpetas antes de mostrar la sesión.
        setPendingSessionId(null);
        await loadSession(cachedTarget, false);
        if (activeSessionRef.current?.id === cachedTarget.id) {
          void withTimeout(saveDirectoryHandle(handle), 2_500).catch((reason: unknown) => {
            console.warn('[Mo Reader] No se pudo recordar la carpeta elegida.', reason);
          });
          console.info('[Mo Reader] Sesión abierta desde el catálogo sin recorrer la biblioteca.');
          return;
        }
        setNeedsLibraryPermission(false);
      }
      // Recorrer y escanear antes de escribir en IndexedDB: un handle guardado
      // por una versión anterior del navegador puede colgarse para siempre.
      const restored = await loadLibraryFromHandle(handle, { persist: true });
      if (openSessionId) {
        const target = restored.find((session) => session.id === openSessionId);
        setPendingSessionId(null);
        if (target) await loadSession(target, false);
        else {
          setLibraryOpen(true);
          setError('La sesión que intentabas abrir ya no está en esta carpeta. Pulsá “Releer carpeta actual” si la moviste.');
        }
      }
      console.info(`[Mo Reader] Carpeta recorrida e indexada en ${Math.round(performance.now() - startedAt)} ms.`);
    } catch (reason) {
      if (reason instanceof DOMException && reason.name === 'AbortError') return;
      setError(reason instanceof Error ? reason.message : 'No se pudo conectar la biblioteca.');
    } finally {
      setLoading('');
      setLibraryProgress(null);
    }
  }

  async function refreshCurrentDirectory(): Promise<void> {
    const handle = storedDirectoryRef.current;
    if (!handle) return chooseDirectory();
    try {
      setLoading('Releyendo carpeta actual…');
      setLibraryNotice('');
      let granted = await requestDirectoryPermission(handle, 'read');
      if (!granted && await directoryPermissionStatus(handle, 2_000) === 'granted') granted = true;
      if (!granted) {
        const permission = await directoryPermissionStatus(handle, 2_000);
        if (permission === 'timeout' || permission === 'denied') {
          storedDirectoryRef.current = null;
          await withTimeout(clearLibraryPointers(), 2_500).catch(() => undefined);
          setNeedsLibraryPermission(true);
          setLibraryNotice('El acceso a la carpeta ya no es válido. Reiniciá la conexión y elegí la carpeta de nuevo.');
          return;
        }
        setNeedsLibraryPermission(true);
        setLibraryNotice('Chrome necesita que confirmes el acceso a la biblioteca.');
        return;
      }
      const refreshed = await loadLibraryFromHandle(handle, { persist: true });
      if (activeSession && !refreshed.some((session) => session.id === activeSession.id)) {
        setError('La sesión abierta fue movida o eliminada. Su progreso se conserva.');
      }
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'No se pudo releer la carpeta actual.');
    } finally {
      setLoading('');
      setLibraryProgress(null);
    }
  }

  async function resetLibraryConnection(): Promise<void> {
    const confirmed = window.confirm('Se olvidará la lista recordada y el acceso a la carpeta. Tus palabras, SRS, progreso y traducciones no se tocan. Después hay que elegir la carpeta de nuevo. ¿Continuar?');
    if (!confirmed) return;
    setLoading('Reiniciando conexión…');
    setLibraryNotice('');
    setError('');
    try {
      await Promise.allSettled([
        withTimeout(clearLibraryPointers(), 2_500),
        withTimeout(clearLibraryCatalog(), 2_500),
        withTimeout(clearSessionSentenceIndexes(), 2_500),
      ]);
      storedDirectoryRef.current = null;
      clearLibraryNavigation(libraryIdRef.current);
      libraryIdRef.current = 'files:default';
      setSessions([]);
      setLibraryRootName('');
      setTreeCurrentPath('');
      setExpandedFolders(new Set());
      setNeedsLibraryPermission(true);
      setLibraryNotice('Biblioteca reiniciada. Elegí la carpeta de nuevo; tus palabras, SRS y progreso siguen guardados.');
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'No se pudo reiniciar la conexión de biblioteca.');
    } finally {
      setLoading('');
    }
  }

  function requestGeneratedTextReview(text: string, model: string): Promise<string | null> {
    return new Promise((resolve) => {
      textReviewResolverRef.current = resolve;
      setTextReviewRequest({ text, model });
    });
  }

  function closeGeneratedTextReview(): void {
    textReviewResolverRef.current?.(null);
    textReviewResolverRef.current = null;
    setTextReviewRequest(null);
  }

  function acceptGeneratedTextReview(text: string): void {
    textReviewResolverRef.current?.(text);
    textReviewResolverRef.current = null;
    setTextReviewRequest(null);
  }

  async function generateDerivedSession(prompt: string, requestedName: string, onProgress?: (message: string) => void): Promise<void> {
    const directory = storedDirectoryRef.current;
    if (!directory) throw new Error(missingFolderMessage());
    if (!await ensureDirectoryPermission(directory, true, 'readwrite')) throw new Error('Concede permiso de escritura para guardar la nueva sesión.');
    if (!aiSecrets.elevenLabsApiKey.trim() || !aiSettings.elevenLabsVoiceId.trim()) throw new Error('Configura primero ElevenLabs y elige una voz.');
    const report = (message: string) => { setLoading(message); onProgress?.(message); console.info('[Mo Reader] Sesión derivada: ' + message); };
    report('Buscando una sesión en preparación…');
    setError('');
    try {
      const savedDraft = await loadGeneratedSessionDraft();
      if (savedDraft && (savedDraft.prompt !== prompt || savedDraft.requestedName !== requestedName)) {
        throw new Error(`Hay otra sesión en preparación: “${savedDraft.requestedName}”. Reanúdala o descártala antes de iniciar una nueva.`);
      }
      const reusableDraft = savedDraft?.prompt === prompt && savedDraft.requestedName === requestedName ? savedDraft : null;
      const generated = reusableDraft
        ? { text: reusableDraft.text, model: reusableDraft.model }
        : await (async () => {
          if (!aiSecrets.openRouterApiKey.trim()) throw new Error('Configura primero la API key de OpenRouter.');
          report('Generando texto chino con OpenRouter…');
          const result = await generateReuseChineseText(prompt, aiSettings, aiSecrets.openRouterApiKey, report);
          await saveGeneratedSessionDraft({ version: 1, prompt, requestedName, text: result.text, model: result.model, stage: 'text-generated', updatedAt: new Date().toISOString() });
          report(`Texto chino guardado localmente · ${result.model}.`);
          return result;
        })();
      if (reusableDraft) report('Texto chino recuperado; no se llamó nuevamente a OpenRouter.');
      const approvedText = await requestGeneratedTextReview(generated.text, generated.model);
      if (!approvedText) return;
      if ([...approvedText].length > MAX_DERIVED_SESSION_CHARACTERS) console.warn(`[Mo Reader] Texto aprobado por encima del límite recomendado: ${[...approvedText].length} caracteres.`);
      const canReuseAudio = reusableDraft?.text === approvedText && reusableDraft.voiceId === aiSettings.elevenLabsVoiceId;
      let audio = canReuseAudio ? reusableDraft.audio : undefined;
      await saveGeneratedSessionDraft({
        version: 1, prompt, requestedName, text: approvedText, model: generated.model,
        ...(audio ? { voiceId: reusableDraft!.voiceId, audio, ttsAlignment: reusableDraft!.ttsAlignment } : {}),
        stage: audio ? reusableDraft?.stage ?? 'audio-persisted' : 'text-approved',
        updatedAt: new Date().toISOString(),
      });
      if (audio) {
        report('Audio recuperado; no se llamó nuevamente al TTS.');
      } else {
        report('Texto confirmado. Generando audio con ElevenLabs…');
        const timedSpeech = await synthesizeSessionWithAlignment(approvedText, aiSettings, aiSecrets.elevenLabsApiKey, undefined, report);
        audio = timedSpeech.audio;
        try {
          await saveAndVerifyGeneratedSessionDraft({
            version: 1, prompt, requestedName, text: approvedText, model: generated.model,
            voiceId: aiSettings.elevenLabsVoiceId, audio, ttsAlignment: timedSpeech.alignment, stage: 'audio-persisted', updatedAt: new Date().toISOString(),
          });
        } catch (reason) {
          downloadEmergencyAudio(audio, requestedName);
          throw new Error(`${reason instanceof Error ? reason.message : 'No se pudo verificar el audio.'} Se descargó una copia MP3 de emergencia; consérvala.`);
        }
        report('Audio guardado localmente.');
      }
      report('Audio recibido. Alineando palabras…');
      const alignment = (reusableDraft?.stage === 'aligned' || reusableDraft?.stage === 'writing-session') && reusableDraft.ttsAlignment
        ? reusableDraft.ttsAlignment
        : await forcedAlignSessionAudio(audio, approvedText, aiSecrets.elevenLabsApiKey);
      await saveAndVerifyGeneratedSessionDraft({
        version: 1, prompt, requestedName, text: approvedText, model: generated.model,
        voiceId: aiSettings.elevenLabsVoiceId, audio, ttsAlignment: alignment, stage: 'aligned', updatedAt: new Date().toISOString(),
      });
      const alignedUnits = buildSessionWordTimings(alignment);
      const words = await segmentChineseWordTimingsWithJieba(alignedUnits);
      if (!words.length) throw new Error('ElevenLabs no devolvió palabras temporizadas.');
      const collection = DERIVED_COLLECTION;
      const referenceSession = activeSession ?? sessions[0];
      const topic = activeSession
        ? getSessionLibraryLocation(activeSession).topic
        : rootContainsTopicLibraries(directory.name, referenceSession)
          ? INBOX_TOPIC
          : referenceSession
            ? getSessionLibraryLocation(referenceSession).topic
            : directory.name;
      const destination = generatedSessionDirectory(directory.name, referenceSession, collection, topic);
      const baseName = uniqueSessionName(safeSessionName(requestedName, 'sesion-hija'), topic, collection, sessions);
      const wordSegments = words.map(({ text, start, end }) => ({ word: text, start, end }));
      const transcript = new Blob([JSON.stringify({ version: 1, title: baseName, metadata: { type: 'derived', parentSession: activeSession?.name ?? null, createdAt: new Date().toISOString() }, word_segments: wordSegments, segments: [{ text: approvedText, start: words[0].start, end: words.at(-1)!.end }] }, null, 2)], { type: 'application/json' });
      await saveAndVerifyGeneratedSessionDraft({
        version: 1, prompt, requestedName, text: approvedText, model: generated.model,
        voiceId: aiSettings.elevenLabsVoiceId, audio, ttsAlignment: alignment, stage: 'writing-session', updatedAt: new Date().toISOString(),
      });
      await writeGeneratedSession(directory, destination, baseName, audio, transcript);
      report(words.length + ' palabras alineadas. Guardando la sesión…');
      console.info('[Mo Reader] Sesión derivada: escribiendo "' + baseName + '" en ' + destination + '.');
      report('Actualizando biblioteca…');
      const references = await collectDirectoryFileHandles(directory);
      const restored = await indexReferences(references);
      void persistLibraryReferences(directory, references);
      rememberLibraryCatalog(directory, restored, references);
      const created = restored.find((session) => session.name === baseName && sessionMatchesDestination(session, topic, collection));
      if (!created) throw new Error('La sesión se creó, pero no apareció en la biblioteca.');
      setReusePackageSource(null);
      await loadSession(created, false);
      await clearGeneratedSessionDraft();
    } finally {
      setLoading('');
    }
  }

  async function createSessionFromUploadedAudio(audio: File, text: string, requestedName: string, onProgress: (message: string) => void): Promise<void> {
    const directory = storedDirectoryRef.current;
    if (!directory) throw new Error(missingFolderMessage());
    if (!await ensureDirectoryPermission(directory, true, 'readwrite')) throw new Error('Concede permiso de escritura para guardar la nueva sesión.');
    if (!aiSecrets.elevenLabsApiKey.trim()) throw new Error('Configura primero la API key de ElevenLabs.');
    const collection = IMPORTED_COLLECTION;
    const referenceSession = sessions[0];
    const topic = INBOX_TOPIC;
    const destination = unclassifiedImportDirectory(directory.name, referenceSession);
    if (!destination) throw new Error('Para importar audio sin clasificar, conecta la carpeta raíz sessions en “Elegir biblioteca o tema”.');
    const report = (message: string) => { setLoading(message); onProgress(message); console.info('[Mo Reader] Audio existente: ' + message); };
    setError('');
    try {
      report('Comprobando duración y saltos del MP3…');
      const validation = await validateUploadedSessionAudio(audio);
      const suppliedText = text.trim();
      let sessionText = suppliedText;
      let timingMethod: 'forced-alignment' | 'speech-to-text' | 'speech-to-text-fallback-alignment';
      let timedUnits: WordTiming[];
      let languageCode: string | undefined;
      let languageProbability: number | null | undefined;
      if (suppliedText) {
        report('Alineando el audio con el texto proporcionado…');
        const alignment = await forcedAlignSessionAudio(audio, suppliedText, aiSecrets.elevenLabsApiKey);
        timedUnits = buildSessionWordTimings(alignment);
        timingMethod = 'forced-alignment';
      } else {
        report('Transcribiendo el audio chino con ElevenLabs…');
        const transcription = await transcribeSessionAudio(audio, aiSecrets.elevenLabsApiKey);
        sessionText = transcription.text;
        languageCode = transcription.languageCode;
        languageProbability = transcription.languageProbability;
        if (transcription.words.length) {
          timedUnits = transcription.words;
          timingMethod = 'speech-to-text';
        } else {
          report('La transcripción llegó sin tiempos por palabra. Aplicando Forced Alignment…');
          const alignment = await forcedAlignSessionAudio(audio, transcription.text, aiSecrets.elevenLabsApiKey);
          timedUnits = buildSessionWordTimings(alignment);
          timingMethod = 'speech-to-text-fallback-alignment';
        }
      }
      const words = timingMethod !== 'speech-to-text' || looksCharacterSegmented(timedUnits)
        ? await segmentChineseWordTimingsWithJieba(timedUnits)
        : timedUnits;
      if (!words.length) throw new Error('ElevenLabs no devolvió unidades temporizadas para este audio.');
      const finalTimestamp = words.at(-1)!.end;
      if (finalTimestamp > validation.duration + 2) throw new Error('Los timestamps exceden la duración real del MP3; no se guardó la sesión.');
      const baseName = uniqueSessionName(safeSessionName(requestedName, 'sesion-audio'), topic, collection, sessions);
      const wordSegments = words.map(({ text: word, start, end }) => ({ word, start, end }));
      const segments = buildTimedSubtitleSegments(words);
      const transcript = new Blob([JSON.stringify({
        version: 1,
        title: baseName,
        metadata: {
          type: 'imported-audio',
          createdAt: new Date().toISOString(),
          timingMethod,
          audioDuration: validation.duration,
          ...(languageCode ? { languageCode, languageProbability } : {}),
        },
        text: sessionText,
        word_segments: wordSegments,
        segments,
      }, null, 2)], { type: 'application/json' });
      report(words.length + (timingMethod === 'speech-to-text' ? ' palabras transcritas. Guardando la sesión…' : ' palabras alineadas. Guardando la sesión…'));
      await writeGeneratedSession(directory, destination, baseName, audio, transcript, `${baseName}.mp3`);
      report('Actualizando biblioteca…');
      const references = await collectDirectoryFileHandles(directory);
      const restored = await indexReferences(references);
      void persistLibraryReferences(directory, references);
      rememberLibraryCatalog(directory, restored, references);
      const created = restored.find((session) => session.name === baseName && sessionMatchesDestination(session, topic, collection));
      if (!created) throw new Error('La sesión se creó, pero no apareció en la biblioteca.');
      setUploadedAudioOpen(false);
      setLibraryOpen(false);
      await loadSession(created, false);
    } finally {
      setLoading('');
    }
  }

  async function reconnectDirectory(openSessionId?: string) {
    const handle = storedDirectoryRef.current;
    if (!handle) return chooseDirectory(openSessionId);
    try {
      setLibraryNotice('');
      setError('');
      let granted = await requestDirectoryPermission(handle, 'read');
      if (!granted && await directoryPermissionStatus(handle, 2_000) === 'granted') granted = true;
      if (!granted) {
        const permission = await directoryPermissionStatus(handle, 2_000);
        if (permission === 'timeout' || permission === 'denied') {
          storedDirectoryRef.current = null;
          await withTimeout(clearLibraryPointers(), 2_500).catch(() => undefined);
          setLibraryNotice('El acceso guardado ya no es válido. Reiniciá la conexión y elegí la carpeta de nuevo.');
        } else {
          setLibraryNotice('Chrome necesita que confirmes el acceso a la biblioteca.');
        }
        setNeedsLibraryPermission(true);
        return;
      }
      setNeedsLibraryPermission(false);
      const targetId = openSessionId ?? getLastSessionId();
      if (targetId && sessions.length > 0) {
        const cachedTarget = sessions.find((session) => session.id === targetId) ?? null;
        if (cachedTarget) {
          // Con el permiso recién concedido, el catálogo ya tiene las rutas.
          // Abrir la sesión directamente evita el recorrido completo.
          setPendingSessionId(null);
          await loadSession(cachedTarget, false);
          if (activeSessionRef.current?.id === cachedTarget.id) return;
        }
        // No se recorre automáticamente: si la caché no alcanza, el usuario
        // decide explícitamente con “Releer carpeta actual”.
        const permissionAfterFailure = await directoryPermissionStatus(handle, 1_500);
        setNeedsLibraryPermission(permissionAfterFailure !== 'granted');
        setError('');
        setPendingSessionId(targetId);
        setLibraryOpen(true);
        setLibraryNotice('No se pudo abrir la sesión desde la lista recordada. La carpeta pudo cambiar; pulsá “Releer carpeta actual” para actualizarla. No se recorrió nada automáticamente.');
        return;
      }
      const restored = await loadLibraryFromHandle(handle, { persist: true });
      const target = openSessionId
        ? restored.find((session) => session.id === openSessionId)
        : restored.find((session) => session.id === getLastSessionId());
      setPendingSessionId(null);
      if (target) {
        await loadSession(target, false);
      } else if (openSessionId) {
        setLibraryOpen(true);
        setError('La sesión que intentabas abrir ya no está en esta carpeta. Pulsá “Releer carpeta actual” si la moviste.');
      }
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'No se pudo volver a conectar la biblioteca.');
    } finally {
      setLoading('');
      setLibraryProgress(null);
    }
  }

  function openLibrarySession(session: ReaderSession): void {
    const handle = storedDirectoryRef.current;
    const needsConnection = !session.audio.file && (needsLibraryPermission || !handle);
    if (!needsConnection) {
      setPendingSessionId(null);
      void loadSession(session);
      return;
    }

    setPendingSessionId(session.id);
    if (handle?.requestPermission) {
      // La petición se lanza en el mismo gesto del usuario, antes de cualquier await.
      void requestDirectoryPermission(handle, 'read').then((granted) => {
        if (granted) {
          setNeedsLibraryPermission(false);
          void reconnectDirectory(session.id);
        } else {
          setNeedsLibraryPermission(true);
          setLibraryNotice('Chrome no dio permiso para abrir la sesión. Pulsá “Reconectar” para intentarlo de nuevo.');
        }
      });
      return;
    }

    // Sin handle o sin requestPermission: el selector también debe abrirse en este gesto.
    void chooseDirectory(session.id);
  }

  // `override` permite reparar la traducción que se acaba de cargar aunque el
  // estado de React todavía no la refleje (el aviso se pulsa antes de re-render).
  async function generateActiveSessionTranslation(override?: { session: ReaderSession; parsed: ParsedSession }) {
    const session = override?.session ?? activeSession;
    const activeParsed = override?.parsed ?? parsed;
    if (!session || !activeParsed) return;

    if (translationAbortRef.current && !translationAbortRef.current.signal.aborted) {
      console.warn('[Mo Reader] Ya hay una traducción en curso.');
      setTranslationNotice({ message: 'Ya hay una traducción en curso. Espera o pulsa Pausar.' });
      return;
    }
    // Autocuración: un intento anterior abortado no debe bloquear el botón.
    translationAbortRef.current = null;

    const requestedDirectory = storedDirectoryRef.current;
    const controller = new AbortController();
    setError('');
    setTranslationNotice(null);
    setTranslationResumeProgress(null);
    setTranslationStatus('Preparando traducción…');

    let writableDirectory: FileSystemDirectoryHandleLike | null = null;
    try {
      // Las credenciales pueden haberse perdido al recargar (modo "solo sesión")
      // o no haberse cargado aún: se reintenta leerlas antes de fallar.
      let apiKey = aiSecrets.openRouterApiKey.trim();
      if (!apiKey) {
        const fresh = await loadAiSecrets(aiSettings.credentialStorage).catch(() => null);
        if (fresh && fresh.openRouterApiKey.trim()) {
          apiKey = fresh.openRouterApiKey.trim();
          setAiSecrets(fresh);
        }
      }
      if (!apiKey) throw new Error('Configura la API key de OpenRouter en IA y voz.');

      if (requestedDirectory) {
        try {
          let writable = await requestDirectoryPermission(requestedDirectory, 'readwrite');
          if (!writable) writable = await ensureDirectoryPermission(requestedDirectory, true, 'readwrite');
          writableDirectory = writable ? requestedDirectory : null;
          if (!writableDirectory) console.warn('[Mo Reader] Permiso de escritura denegado; la traducción se guardará en el dispositivo.');
        } catch (reason) {
          console.warn('[Mo Reader] No se pudo pedir permiso de escritura; se guardará en el dispositivo.', reason);
          writableDirectory = null;
        }
      }

      translationAbortRef.current = controller;
      setTranslationStatus('Generando traducción…');

      const timedSegments = buildTimedSubtitleSegments(activeParsed.words);
      if (!timedSegments.length) throw new Error('La sesión no tiene palabras con tiempos para traducir.');
      const result = await translateSessionSegments(
        timedSegments,
        aiSettings,
        apiKey,
        (done, total) => setTranslationStatus(`Traduciendo ${done} de ${total} segmentos…`),
        session.id,
        controller.signal,
        activeParsed.segments.some((segment) => segment.translation)
          ? { language: 'es', model: '', segments: activeParsed.segments.map((segment) => ({ start: segment.start, end: segment.end, text: segment.text, translation: segment.translation ?? '' })) }
          : null,
      );

      const quality = translationQualityReport(result.segments.map((segment) => ({ ...segment, translation: segment.translation ?? '' })));
      console.info('[Mo Reader] Traducción lista:', {
        sesión: session.name,
        líneas: quality.total,
        largas: quality.long,
        rápidas: quality.fast,
        sinTraducir: quality.untranslated,
        peorCaracteresPorSegundo: quality.worstCharactersPerSecond,
      });
      if (quality.untranslated > 0) console.warn(`[Mo Reader] ${quality.untranslated} línea(s) quedaron sin texto en español.`);
      if (quality.fast > 0) console.warn(`[Mo Reader] ${quality.fast} línea(s) superan 22 caracteres por segundo (máx. ${quality.worstCharactersPerSecond}).`);
      await saveSessionTranslation(session.id, result);
      await clearSessionTranslationJob(session.id).catch((reason) => console.warn('[Mo Reader] No se pudo limpiar el trabajo de traducción.', reason));
      setTranslationResumeProgress(null);

      const download = () => downloadBlobFile(
        new Blob([JSON.stringify(result, null, 2)], { type: 'application/json' }),
        `${safeSessionName(session.name, 'sesion')}.es.json`,
      );

      if (writableDirectory) {
        const targetDirectory = writableDirectory;
        const translationBlob = new Blob([JSON.stringify(result, null, 2)], { type: 'application/json' });
        let sessionFolder = directoryHandlesRef.current.get(normalizeLibraryPath(session.folderPath)) ?? null;
        let written = false;
        try {
          if (!sessionFolder) {
            // Primero la vía liviana; solo si falla se recorre para obtener el
            // handle directo de la carpeta de la sesión.
            try {
              await writeSessionTranslation(targetDirectory, session.folderPath, session.name, translationBlob);
              written = true;
            } catch (firstReason) {
              sessionFolder = await resolveSessionFolderHandle(targetDirectory, session.folderPath);
              if (!sessionFolder) throw firstReason;
              await writeTranslationToSessionFolder(sessionFolder, session.name, translationBlob);
              written = true;
            }
          } else {
            await writeTranslationToSessionFolder(sessionFolder, session.name, translationBlob);
            written = true;
          }
        } catch (reason) {
          const detail = reason instanceof Error && reason.name ? ` (${reason.name})` : '';
          console.warn('[Mo Reader] No se pudo escribir el .es.json en la carpeta; queda guardada en el dispositivo.', reason);
          applyLocalTranslation(session, result, activeParsed);
          setTranslationNotice({
            message: `No se pudo escribir en la carpeta${detail}; la traducción quedó guardada en este dispositivo.`,
            action: { label: 'Descargar .es.json', run: download },
          });
        }

        if (written) {
          parsedSessionCacheRef.current.delete(session.id);
          try {
            const walk = await walkDirectoryReport(targetDirectory);
            directoryHandlesRef.current = new Map(
              walk.directories.map((entry) => [normalizeLibraryPath(entry.path), entry.handle]),
            );
            const references = walk.entries;
            const restored = await indexReferences(references);
            void persistLibraryReferences(targetDirectory, references);
            rememberLibraryCatalog(targetDirectory, restored, references);
            const created = restored.find((candidate) => candidate.id === session.id);
            setSessions(restored);
            if (created) await loadSession(created, false);
          } catch (reason) {
            console.warn('[Mo Reader] La traducción se escribió, pero no se pudo actualizar la biblioteca.', reason);
          }
          setTranslationNotice({ message: 'Traducción guardada en la carpeta de la sesión.', action: { label: 'Descargar copia', run: download } });
        }
      } else {
        applyLocalTranslation(session, result, activeParsed);
        setTranslationNotice({
          message: isFolderWritable() ? 'Traducción guardada en este dispositivo.' : 'Este navegador no puede escribir en carpetas: la traducción quedó guardada en el dispositivo.',
          action: { label: 'Descargar .es.json', run: download },
        });
      }
    } catch (reason) {
      if (reason instanceof DOMException && reason.name === 'AbortError') {
        setTranslationResumeProgress(await getSessionTranslationJobProgress(session.id).catch(() => null));
      } else {
        console.error('[Mo Reader] La traducción falló.', reason);
        setError(reason instanceof Error ? reason.message : 'No se pudo generar la traducción.');
      }
    } finally {
      if (translationAbortRef.current === controller) translationAbortRef.current = null;
      setTranslationStatus('');
    }
  }

  const resetActiveSessionTranslation = useCallback(async () => {
    const session = activeSession;
    if (!session) return;
    const confirmed = window.confirm('Se borrará la traducción guardada en este dispositivo y se generará de nuevo. El .es.json de la carpeta se sobrescribirá al terminar. ¿Continuar?');
    if (!confirmed) return;
    try {
      await deleteSessionTranslation(session.id);
    } catch (reason) {
      console.warn('[Mo Reader] No se pudo borrar la traducción local.', reason);
    }
    const current = parsedSessionCacheRef.current.get(session.id) ?? parsed;
    if (current) {
      const stripped: ParsedSession = { ...current, segments: current.segments.map((segment) => ({ ...segment, translation: undefined })) };
      parsedSessionCacheRef.current.set(session.id, stripped);
      setParsed(stripped);
      await generateActiveSessionTranslation({ session, parsed: stripped });
    }
  }, [activeSession, parsed]);

  function applyLocalTranslation(session: ReaderSession, result: SessionTranslationResult, fallbackParsed?: ParsedSession): void {
    const current = parsedSessionCacheRef.current.get(session.id) ?? fallbackParsed ?? parsed;
    if (!current) return;
    const base = current.segments.length ? current.segments : buildTimedSubtitleSegments(current.words);
    const merged: ParsedSession = { ...current, segments: mergeTranslations(base, result) };
    parsedSessionCacheRef.current.set(session.id, merged);
    if (activeSession?.id === session.id) setParsed(merged);
  }

  async function materializeSessionFiles(session: ReaderSession) {
    const startedAt = performance.now();
    const open = () => Promise.all([
      materializeLibraryFile(session.audio),
      materializeLibraryFile(session.transcript),
      session.translation ? materializeLibraryFile(session.translation) : Promise.resolve(undefined),
    ]);
    try {
      const files = await open();
      return { files, mode: 'rápida' as const, locateMs: Math.round(performance.now() - startedAt) };
    } catch (initialReason) {
      const directory = storedDirectoryRef.current;
      if (!directory) throw initialReason;
      console.warn('[Mo Reader] La resolución rápida falló; reintentando la sesión con handles directos.', initialReason);
      const references = await collectDirectoryFileHandles(directory);
      void persistLibraryReferences(directory, references);
      const directFiles = new Map(libraryFilesFromHandleReferences(references).map((entry) => [entry.path.replace(/\\/g, '/'), entry]));
      const direct = (entry: typeof session.audio) => directFiles.get(entry.path.replace(/\\/g, '/')) ?? entry;
      const files = await Promise.all([
        materializeLibraryFile(direct(session.audio)),
        materializeLibraryFile(direct(session.transcript)),
        session.translation ? materializeLibraryFile(direct(session.translation)) : Promise.resolve(undefined),
      ]);
      return {
        files,
        mode: 'compatibilidad' as const,
        locateMs: Math.round(performance.now() - startedAt),
        fastError: initialReason instanceof Error ? initialReason.message : 'Error desconocido al resolver las rutas.',
      };
    }
  }

  async function loadSession(session: ReaderSession, offerListeningPreview = true) {
    translationAbortRef.current?.abort();
    translationAbortRef.current = null;
    const requestId = ++sessionLoadRequestRef.current;
    const startedAt = performance.now();
    persistCurrentProgress();
    audioRef.current?.pause();
    playingRef.current = false;
    stopAnimation();
    stopTranscriptScroll();
    setLoading('Cargando sesión…');
    setTranslationStatus('');
    setTranslationResumeProgress(null);
    setTranslationNotice(null);
    setError('');
    void getSessionTranslationJobProgress(session.id).then((progress) => {
      if (requestId === sessionLoadRequestRef.current) setTranslationResumeProgress(progress);
    }).catch(() => undefined);
    try {
      const located = await materializeSessionFiles(session);
      const [audio, transcript, translation] = located.files;
      const parsingStartedAt = performance.now();
      if (requestId !== sessionLoadRequestRef.current) return;
      let nextParsed = parsedSessionCacheRef.current.get(session.id);
      if (!nextParsed) {
        const baseParsed = parseSessionJson(await readJson(transcript.file, 'la transcripción'));
        const base = looksCharacterSegmented(baseParsed.words)
          ? { ...baseParsed, words: await segmentChineseWordTimingsWithJieba(baseParsed.words) }
          : baseParsed;
        if (requestId !== sessionLoadRequestRef.current) return;
        if (base.words.length === 0) throw new Error('La sesión no contiene timestamps válidos por palabra.');
        let segments = base.segments;
        let warnings = base.warnings;
        if (translation) {
          try {
            segments = mergeTranslations(base.segments, await readJson(translation.file, 'la traducción'));
          } catch {
            warnings = [...warnings, 'No se pudo leer la traducción; la sesión continúa sin subtítulos traducidos.'];
          }
        } else {
          // Navegadores sin File System Access (p. ej. Brave) no pueden leer el
          // .es.json del disco: usamos la traducción guardada en el dispositivo.
          try {
            const stored = await loadSessionTranslation(session.id);
            if (stored) segments = mergeTranslations(base.segments, stored);
          } catch (reason) {
            console.warn('[Mo Reader] No se pudo leer la traducción guardada en el dispositivo.', reason);
          }
        }
        if (requestId !== sessionLoadRequestRef.current) return;
        const loadedParsed: ParsedSession = { ...base, segments, warnings };
        const dirtyTranslations = segments.filter((segment) => segment.translation && !isCleanTranslation(segment.translation, segment.text)).length;
        if (dirtyTranslations > 0) {
          console.warn(`[Mo Reader] La traducción guardada tiene ${dirtyTranslations} línea(s) con caracteres chinos.`);
          setTranslationNotice({
            message: `La traducción guardada incluye ${dirtyTranslations} línea(s) con texto chino. Vuelve a traducirla para corregirlas.`,
            action: { label: 'Reparar traducción', run: () => void generateActiveSessionTranslation({ session, parsed: loadedParsed }) },
          });
        }
        nextParsed = loadedParsed;
        parsedSessionCacheRef.current.set(session.id, nextParsed);
        if (parsedSessionCacheRef.current.size > 3) {
          const oldest = parsedSessionCacheRef.current.keys().next().value;
          if (oldest) parsedSessionCacheRef.current.delete(oldest);
        }
      }
      if (requestId !== sessionLoadRequestRef.current) return;
      let previewRecords: WordRecord[] = [];
      if (offerListeningPreview && sessionListeningPreview) {
        try {
          const latestRecords = await getAllWordRecords();
          if (requestId !== sessionLoadRequestRef.current) return;
          setWordRecords(latestRecords);
          previewRecords = buildSessionListeningQueue(nextParsed.words.map((word) => word.text), latestRecords);
        } catch (reason) {
          console.warn('[Mo Reader] No se pudo preparar la escucha previa; se abrirá directamente el lector.', reason);
        }
      }
      sessionLoadMetricsRef.current = { name: session.name, startedAt, parsedAt: performance.now(), words: nextParsed.words.length };
      if (objectUrlRef.current) URL.revokeObjectURL(objectUrlRef.current);
      objectUrlRef.current = URL.createObjectURL(audio.file);
      saveLastSessionId(session.id);
      const existingProgress = getProgress(session.id);
      saveProgress(session.id, {
        currentTime: existingProgress?.currentTime ?? 0,
        duration: existingProgress?.duration ?? 0,
        completed: existingProgress?.completed ?? false,
        lastOpenedAt: new Date().toISOString(),
      });
      saveRecentSession(libraryIdRef.current, session.id);
      activeSessionRef.current = { ...session, audio };
      setActiveSession({ ...session, audio });
      setParsed(nextParsed);
      if (transcript.file) {
        const signature = sessionSearchSignature(transcript.file, translation?.file);
        void saveSessionSentenceIndex(createSessionSentenceIndex(session.id, signature, nextParsed.words, nextParsed.segments))
          .catch((reason: unknown) => console.warn('[Mo Reader] No se pudo preparar el índice de oraciones de la sesión.', reason));
      }
      setExcerptSelectionMode(false);
      setExcerptSelectionStart(null);
      setExcerptSelectionEnd(null);
      setExcerptSelectionStatus('');
      setContextualExplanationOpen(false);
      if (tapTimerRef.current !== null) {
        window.clearTimeout(tapTimerRef.current);
        tapTimerRef.current = null;
      }
      if (pressGestureRef.current) {
        window.clearTimeout(pressGestureRef.current.timer);
        pressGestureRef.current = null;
      }
      suppressedClickRef.current = null;
      setRenderedWordCount(Math.min(INITIAL_WORD_COUNT, nextParsed.words.length));
      setCurrentTime(0);
      activeWordIndexRef.current = -1;
      previousActiveWordRef.current = -1;
      activeSegmentIndexRef.current = -1;
      targetHudEntryRef.current = null;
      lastTrackedWordIndexRef.current = -1;
      lastTrackedAudioTimeRef.current = -1;
      scrollTargetRef.current = 0;
      scrollFrameTimeRef.current = 0;
      scrollPositionRef.current = 0;
      scrollVelocityRef.current = 0;
      readerPositionRef.current = null;
      transcriptMetricsRef.current = null;
      lastTranscriptWidthRef.current = 0;
      if (transcriptRef.current) transcriptRef.current.scrollTop = 0;
      transcriptWindowRef.current = null;
      setTranscriptWindow(null);
      setActiveSegmentIndex(-1);
      setTargetHudEntry(null);
      setDuration(0);
      playingRef.current = false;
      setPlaying(false);
      setDisplayedHudEntry(null);
      setHudFading(false);
      setLibraryOpen(false);
      setSessionPreviewRecords(previewRecords);
      setScreen(previewRecords.length ? 'session-listening' : 'reader');
      wordRefs.current = [];
      const totalMs = Math.round(performance.now() - startedAt);
      console.info('[Mo Reader] Sesión preparada.', {
        session: session.name,
        route: located.mode,
        locateMs: located.locateMs,
        prepareMs: Math.round(performance.now() - parsingStartedAt),
        totalMs,
        words: nextParsed.words.length,
        ...(located.fastError ? { fastError: located.fastError } : {}),
      });
    } catch (reason) {
      if (requestId === sessionLoadRequestRef.current) {
        const message = reason instanceof Error ? reason.message : 'No se pudo abrir la sesión.';
        if (isPermissionError(reason)) {
          setNeedsLibraryPermission(true);
          setPendingSessionId(session.id);
          setLibraryOpen(true);
          setError('Chrome necesita que reconectes la carpeta para abrir esta sesión. Pulsá “Reconectar” y se abrirá.');
        } else {
          setError(message);
        }
        console.error('[Mo Reader] No se pudo preparar la sesión.', { session: session.name, totalMs: Math.round(performance.now() - startedAt), error: message });
      }
    } finally {
      if (requestId === sessionLoadRequestRef.current) setLoading('');
    }
  }

  function onAudioMetadata(audio: HTMLAudioElement) {
    setDuration(audio.duration);
    audio.playbackRate = speed;
    audio.volume = volume;
    if (activeSession) {
      const progress = getProgress(activeSession.id);
      if (progress && progress.currentTime < audio.duration - 1) {
        audio.currentTime = progress.currentTime;
        setCurrentTime(progress.currentTime);
        synchronizeKaraoke(progress.currentTime);
      }
    }
  }

  function togglePlayback() {
    const audio = audioRef.current;
    if (!audio || !activeSession) return;
    if (audio.paused) playSafely(audio);
    else audio.pause();
  }

  const seekTo = useCallback((value: number) => {
    const audio = audioRef.current;
    if (!audio) return;
    audio.currentTime = Math.max(0, Math.min(value, duration || value));
    setCurrentTime(audio.currentTime);
    synchronizeKaraoke(audio.currentTime);
  }, [duration, synchronizeKaraoke]);

  const playReferenceClip = useCallback(async (reference: SentenceReference) => {
    const source = reference.sources.find((item) => availableSessionIds.has(item.sessionId));
    if (!source) return;
    const sourceSession = sessions.find((session) => session.id === source.sessionId);
    if (!sourceSession) return;

    audioRef.current?.pause();
    stopReferencePlayback();
    const token = referencePlaybackTokenRef.current;

    try {
      const materialized = await materializeLibraryFile(sourceSession.audio);
      if (referencePlaybackTokenRef.current !== token) return;

      const url = URL.createObjectURL(materialized.file);
      referenceClipSourceUrlRef.current = url;
      const start = Math.max(0, source.audioStart ?? source.start - 0.15);
      const end = Math.max(start + 0.2, source.audioEnd ?? source.end + 0.3);
      const audio = new Audio(url);
      audio.preload = 'auto';
      referenceClipAudioRef.current = audio;
      setPlayingReferenceId(reference.id);

      const finish = () => {
        if (referenceClipAudioRef.current !== audio) return;
        stopReferencePlayback();
      };
      const onTimeUpdate = () => {
        if (audio.currentTime >= end - 0.02) finish();
      };
      referenceClipListenerRef.current = onTimeUpdate;
      audio.addEventListener('timeupdate', onTimeUpdate);
      audio.addEventListener('ended', finish, { once: true });
      audio.addEventListener('error', finish, { once: true });

      audio.addEventListener('playing', () => {
        referenceClipTimerRef.current = window.setTimeout(finish, Math.max(250, (end - audio.currentTime) * 1000 + 40));
      }, { once: true });

      const begin = () => {
        audio.currentTime = start;
        void audio.play().catch((reason: unknown) => {
          console.warn('[Mo Reader] No se pudo reproducir la oración.', reason);
          finish();
        });
      };

      if (audio.readyState >= 1) begin();
      else audio.addEventListener('loadedmetadata', begin, { once: true });
    } catch (reason) {
      if (referencePlaybackTokenRef.current !== token) return;
      console.warn('[Mo Reader] No se pudo cargar el audio de la sesión de la oración.', reason);
      setReferenceAudioError('No se pudo cargar el audio de la sesión de esta oración.');
    }
  }, [availableSessionIds, sessions, stopReferencePlayback]);

  const playReferenceTts = useCallback(async (reference: SentenceReference) => {
    const audioMeta = reference.audio;
    if (audioMeta.kind !== 'tts') return;
    audioRef.current?.pause();
    stopReferencePlayback();
    const token = referencePlaybackTokenRef.current;
    try {
      const record = await loadReferenceAudio(audioMeta.key);
      if (referencePlaybackTokenRef.current !== token) return;
      if (!record) {
        setReferenceAudioError('No se encontró el audio TTS guardado. Regénéralo.');
        return;
      }
      const url = URL.createObjectURL(record.audio);
      referenceTtsUrlRef.current = url;
      const audio = new Audio(url);
      referenceTtsAudioRef.current = audio;
      setPlayingReferenceId(reference.id);
      audio.onended = () => { if (referenceTtsAudioRef.current === audio) stopReferencePlayback(); };
      audio.onerror = () => { if (referenceTtsAudioRef.current === audio) stopReferencePlayback(); };
      await audio.play().catch((reason: unknown) => {
        console.warn('[Mo Reader] No se pudo reproducir el audio TTS.', reason);
        if (referenceTtsAudioRef.current === audio) stopReferencePlayback();
      });
    } catch (reason) {
      setReferenceAudioError(reason instanceof Error ? reason.message : 'No se pudo recuperar el audio TTS.');
    }
  }, [stopReferencePlayback]);

  const playReferenceAudio = useCallback((reference: SentenceReference) => {
    if (playingReferenceId === reference.id) {
      stopReferencePlayback();
      return;
    }
    if (reference.audio.kind === 'tts') {
      void playReferenceTts(reference);
      return;
    }
    playReferenceClip(reference);
  }, [playReferenceClip, playReferenceTts, playingReferenceId, stopReferencePlayback]);

  const openReferenceInReader = useCallback(async (reference: SentenceReference) => {
    const source = reference.sources.find((item) => availableSessionIds.has(item.sessionId));
    if (!source) return;
    const sourceSession = sessions.find((session) => session.id === source.sessionId);
    if (!sourceSession) return;

    stopReferencePlayback();
    setScreen('reader');
    closeWordModal();

    if (activeSessionRef.current?.id !== sourceSession.id) {
      await loadSession(sourceSession, false);
      if (activeSessionRef.current?.id !== sourceSession.id) return;
    }

    const seekWhenReady = (attempt = 0) => {
      if (activeSessionRef.current?.id !== sourceSession.id) return;
      const audio = audioRef.current;
      if (!audio) return;
      if (audio.readyState >= 1) {
        seekTo(source.start);
        playSafely(audio);
        return;
      }
      if (attempt < 20) window.setTimeout(() => seekWhenReady(attempt + 1), 50);
      else setError('No se pudo preparar el audio de la sesión para saltar a la oración.');
    };
    window.setTimeout(() => seekWhenReady(), 0);
  }, [availableSessionIds, closeWordModal, loadSession, seekTo, sessions, stopReferencePlayback]);

  function jumpWords(offset: number) {
    if (!parsed?.words.length) return;
    const currentIndex = activeWordIndexRef.current;
    const base = currentIndex >= 0 ? currentIndex : 0;
    const target = Math.max(0, Math.min(parsed.words.length - 1, base + offset));
    seekTo(parsed.words[target].start);
  }

  async function applyUpdate(): Promise<void> {
    if (!('serviceWorker' in navigator)) return;
    const registration = updateRegistration ?? await navigator.serviceWorker.getRegistration();
    if (!registration) { window.location.reload(); return; }
    // Preferimos el worker en espera; si ya activó, recargamos directamente.
    if (registration.waiting) registration.waiting.postMessage({ type: 'SKIP_WAITING' });
    else window.location.reload();
  }

  const onWordSingleTap = useCallback((index: number) => {
    if (excerptSelectionMode) {
      if (tapTimerRef.current !== null) window.clearTimeout(tapTimerRef.current);
      tapTimerRef.current = null;
      if (excerptSelectionStart === null) {
        setExcerptSelectionStart(index);
        setExcerptSelectionEnd(index);
        setExcerptSelectionStatus('Inicio marcado. Toca la última palabra del fragmento.');
      } else {
        setExcerptSelectionEnd(index);
        setExcerptSelectionStatus(`${Math.abs(index - excerptSelectionStart) + 1} elementos seleccionados.`);
      }
      return;
    }
    const suppressed = suppressedClickRef.current;
    if (suppressed?.index === index && performance.now() <= suppressed.until) {
      suppressedClickRef.current = null;
      return;
    }
    suppressedClickRef.current = null;
    if (tapTimerRef.current !== null) window.clearTimeout(tapTimerRef.current);
    tapTimerRef.current = window.setTimeout(() => {
      const word = parsed?.words[index];
      if (!word) return;
      const hanzi = word.text.trim();
      const entry = effectiveDictionary.get(hanzi) ?? { hanzi, pinyin: '', meaning: '', hoverCount: 0, lexicalStatus: 'provisional' as const };
      audioRef.current?.pause();
      seekTo(word.start);
      if (entry.hanzi) void recordWordInteraction({ type: 'word_tapped', entry, sessionId: activeSession?.id })
        .catch((reason: unknown) => console.warn('[Mo Reader] No se pudo registrar el tap.', reason));
      tapTimerRef.current = null;
    }, TAP_DELAY_MS);
  }, [activeSession, effectiveDictionary, excerptSelectionMode, excerptSelectionStart, parsed, seekTo]);

  function beginExcerptSelection(): void {
    audioRef.current?.pause();
    if (tapTimerRef.current !== null) window.clearTimeout(tapTimerRef.current);
    tapTimerRef.current = null;
    if (pressGestureRef.current) window.clearTimeout(pressGestureRef.current.timer);
    pressGestureRef.current = null;
    setExcerptSelectionMode(true);
    setExcerptSelectionStart(null);
    setExcerptSelectionEnd(null);
    setExcerptSelectionStatus('Toca la primera palabra del fragmento.');
  }

  function cancelExcerptSelection(): void {
    setContextualExplanationOpen(false);
    setExcerptSelectionMode(false);
    setExcerptSelectionStart(null);
    setExcerptSelectionEnd(null);
    setExcerptSelectionStatus('');
  }

  async function copyExcerptSelection(): Promise<void> {
    if (!parsed || excerptSelectionStart === null || excerptSelectionEnd === null) return;
    const text = buildWordRangeText(parsed.words, excerptSelectionStart, excerptSelectionEnd);
    if (!text) {
      setExcerptSelectionStatus('El fragmento seleccionado está vacío.');
      return;
    }
    try {
      await copyToClipboard(text);
      setExcerptSelectionStatus(`${[...text].length} caracteres copiados al portapapeles.`);
    } catch (reason) {
      setExcerptSelectionStatus(reason instanceof Error ? reason.message : 'No se pudo copiar el fragmento.');
    }
  }

  async function explainExcerptSelection(targetWord: string | null): Promise<ContextualExplanation> {
    const explanation = await generateContextualExplanation(excerptSelectionText, targetWord, aiSettings, aiSecrets.openRouterApiKey);
    await saveContextualExplanation(explanation);
    return explanation;
  }

  const loadSavedExcerptExplanation = useCallback((targetWord: string | null) => loadContextualExplanation(excerptSelectionText, targetWord), [excerptSelectionText]);

  function openSavedContextualExplanation(explanation: ContextualExplanation): void {
    setSavedContextualExplanation(explanation);
    setContextualExplanationOpen(true);
  }

  const onWordDoubleTap = useCallback((index: number) => {
    if (tapTimerRef.current !== null) window.clearTimeout(tapTimerRef.current);
    tapTimerRef.current = null;
    const word = parsed?.words[index];
    if (!word) return;
    seekTo(word.start);
    playSafely(audioRef.current);
  }, [parsed, seekTo]);

  const onWordPressStart = useCallback((index: number, pointerId: number, startX: number, startY: number) => {
    if (pressGestureRef.current) window.clearTimeout(pressGestureRef.current.timer);
    const timer = window.setTimeout(() => {
      const word = parsed?.words[index];
      if (!word) return;
      const hanzi = word.text.trim();
      const entry = effectiveDictionary.get(hanzi) ?? { hanzi, pinyin: '', meaning: '', hoverCount: 0, lexicalStatus: 'provisional' as const };
      if (tapTimerRef.current !== null) window.clearTimeout(tapTimerRef.current);
      tapTimerRef.current = null;
      suppressedClickRef.current = { index, until: performance.now() + 1_200 };
      const context = parsed.words
        .slice(Math.max(0, index - 8), Math.min(parsed.words.length, index + 9))
        .map((item) => item.text.trim())
        .join('');
      presentWordModal(entry, 'replace', context);
      void recordWordInteraction({ type: 'word_card_opened', entry, sessionId: activeSession?.id }).then((updated) => {
        setWordRecords((current) => current.some((record) => record.word === updated.word) ? current.map((record) => record.word === updated.word ? updated : record) : [...current, updated]);
      }).catch((reason: unknown) => console.warn('[Mo Reader] No se pudo registrar la consulta.', reason));
    }, LONG_PRESS_DELAY_MS);
    pressGestureRef.current = { pointerId, index, startX, startY, timer };
  }, [activeSession, effectiveDictionary, parsed, presentWordModal]);

  const openAiSettings = useCallback(() => {
    void reloadAiSecrets().finally(() => setAiSettingsOpen(true));
  }, [reloadAiSecrets]);

  const generateReferenceTts = useCallback(async (reference: SentenceReference) => {
    if (referenceAudioStatus[reference.id] === 'loading') return;
    if (!canSynthesizeWithFallback(aiSettings, aiSecrets)) {
      setReferenceAudioError('Configura ElevenLabs o Azure en IA y voz.');
      openAiSettings();
      return;
    }
    if (reference.audio.kind !== 'tts' && !window.confirm('Esto reemplazará el audio de sesión de esta oración de forma permanente. ¿Continuar?')) return;

    stopReferencePlayback();
    setReferenceAudioStatus((current) => ({ ...current, [reference.id]: 'loading' }));
    setReferenceAudioError('');
    try {
      const updated = await generateReferenceAudio({ reference, settings: aiSettings, secrets: aiSecrets });
      setReferences((current) => current.map((item) => item.id === updated.id ? updated : item));
      setReferenceAudioStatus((current) => {
        const next = { ...current };
        delete next[reference.id];
        return next;
      });
      void deleteOrphanedReferenceAudio().catch((reason: unknown) => console.warn('[Mo Reader] No se pudieron limpiar audios TTS huérfanos.', reason));
    } catch (reason) {
      setReferenceAudioStatus((current) => ({ ...current, [reference.id]: 'error' }));
      setReferenceAudioError(reason instanceof Error ? reason.message : 'No se pudo generar el audio TTS.');
    }
  }, [aiSecrets, aiSettings, openAiSettings, referenceAudioStatus, stopReferencePlayback]);

  const saveAiConfiguration = useCallback(async (settings: AiSettings, secrets: AiSecrets, enableSessionListeningPreview: boolean) => {
    saveAiSettings(settings);
    const merged = await mergeAiSecrets(secrets, settings.credentialStorage);
    const savedAt = settings.credentialStorage === 'device' ? await loadAiSecretsSavedAt() : null;
    setAiSettings(settings);
    setAiSecrets(merged);
    setAiSecretsSavedAt(savedAt);
    setAiSecretsError('');
    setSessionListeningPreview(enableSessionListeningPreview);
  }, []);

  const clearAiConfiguration = useCallback(async () => {
    await clearAiSecrets();
    setAiSecrets({ ...EMPTY_AI_SECRETS });
    setAiSecretsSavedAt(null);
    setAiSecretsError('');
  }, []);

  const loadSavedContextualAudio = useCallback(async (explanation: ContextualExplanation): Promise<ContextualAudioRecord | null> => {
    const stored = await loadContextualAudio(explanation.fragment, explanation.targetWord);
    return stored && contextualAudioIsUsable(stored, explanation) ? stored : null;
  }, []);

  const generateSavedContextualAudio = useCallback(async (explanation: ContextualExplanation, signal: AbortSignal): Promise<ContextualAudioRecord> => {
    const narration = contextualAudioText(explanation);
    const generated = await synthesizePreferredChineseText(narration, aiSettings, aiSecrets, signal);
    const audio = generated.audio;
    const record: ContextualAudioRecord = {
      version: CONTEXTUAL_AUDIO_VERSION,
      explanationKey: contextualExplanationKey(explanation.fragment, explanation.targetWord),
      signature: contextualAudioSignature(explanation, aiSettings),
      text: narration,
      audio,
      generation: {
        provider: generated.provider,
        model: generated.model,
        voiceId: generated.voice,
        voiceName: generated.voice,
        ...(generated.provider === 'elevenlabs' ? { profile: aiSettings.elevenLabsProfile, stability: aiSettings.elevenLabsStability, similarity: aiSettings.elevenLabsSimilarity } : {}),
        generatedAt: new Date().toISOString(),
        mimeType: audio.type || 'audio/mpeg',
        characterCount: generated.characterCount,
      },
    };
    await saveContextualAudio(record);
    setContextualLibraryRevision((current) => current + 1);
    return record;
  }, [aiSecrets, aiSettings]);

  const recordContextualAudioPlayed = useCallback((explanation: ContextualExplanation) => {
    void recordContextualActivity(explanation, 'audio-play').then(() => setContextualLibraryRevision((current) => current + 1)).catch(() => undefined);
  }, []);

  const refreshRestoredWordInsight = useCallback(() => {
    const entry = wordModalEntry;
    if (entry) {
      void loadWordInsight(entry.hanzi).then((insight) => {
        if (wordModalWordRef.current === entry.hanzi) setWordModalInsight(insight);
      }).catch(() => undefined);
    }
    void refreshWordRecords();
    void refreshSrsCards();
    void refreshTutorArtifacts();
    const restoredPreferences = loadPreferences(DEFAULT_PREFERENCES);
    setShowTones(restoredPreferences.showTones);
    setSessionListeningPreview(restoredPreferences.sessionListeningPreview);
    setSubtitleColor(normalizeSubtitleColor(restoredPreferences.subtitleColor));
    setSubtitleFontSize(normalizeSubtitleFontSize(restoredPreferences.subtitleFontSize));
    void loadStoredBackupDictionary().then(setRestoredDictionary).catch((reason: unknown) => console.warn('[Mo Reader] No se pudo refrescar el diccionario restaurado.', reason));
  }, [refreshSrsCards, refreshTutorArtifacts, refreshWordRecords, wordModalEntry]);

  const recordInteraction = useCallback((type: Parameters<typeof recordWordInteraction>[0]['type'], entry: DictionaryEntry, details: Partial<Pick<Parameters<typeof recordWordInteraction>[0], 'provider' | 'model' | 'costUsd' | 'linguistics'>> = {}) => {
    void recordWordInteraction({ type, entry, sessionId: activeSession?.id, ...details }).then((updated) => {
      setWordRecords((current) => current.some((record) => record.word === updated.word)
        ? current.map((record) => record.word === updated.word ? updated : record)
        : [...current, updated]);
    }).catch((reason: unknown) => console.warn('[Mo Reader] No se pudo registrar la interacción.', reason));
  }, [activeSession]);

  const generateCurrentInsight = useCallback(async () => {
    const entry = wordModalEntry;
    if (!entry || insightStatus === 'loading') return;
    if (!hasLexicalEntryValue(entry)) {
      setInsightStatus('error');
      setInsightError('Genera primero la ficha léxica de la palabra: la explicación necesita pinyin y significado.');
      return;
    }
    setInsightStatus('loading');
    setInsightError('');
    recordInteraction('insight_requested', entry, { provider: 'openrouter', model: aiSettings.openRouterWordModel });
    try {
      const generated = await generateWordInsight(entry, wordModalContextRef.current, aiSettings, aiSecrets.openRouterApiKey);
      await saveWordInsight(generated);
      if (wordModalWordRef.current !== entry.hanzi) return;
      setWordModalInsight(generated);
      setInsightStatus('idle');
      recordInteraction('insight_generated', entry, { provider: generated.generation.provider, model: generated.generation.model, costUsd: generated.generation.costUsd, linguistics: generated.linguistics });
    } catch (reason) {
      if (wordModalWordRef.current !== entry.hanzi) return;
      setInsightStatus('error');
      setInsightError(reason instanceof Error ? reason.message : 'No se pudo generar la explicación china.');
      recordInteraction('insight_failed', entry, { provider: 'openrouter', model: aiSettings.openRouterWordModel });
    }
  }, [aiSecrets.openRouterApiKey, aiSettings, insightStatus, recordInteraction, wordModalEntry]);

  const generateCurrentLexicalEntry = useCallback(async () => {
    const current = wordModalEntry;
    if (!current || lexicalStatus === 'loading') return;
    setLexicalStatus('loading');
    setLexicalError('');
    try {
      const generated = await generateLexicalEntry(current.hanzi, wordModalContextRef.current, aiSettings, aiSecrets.openRouterApiKey);
      const entry = lexicalEntryToDictionary(generated);
      const updated = await recordWordInteraction({
        type: 'lexical_generated',
        entry,
        sessionId: activeSession?.id,
        provider: generated.source.provider,
        model: generated.source.model,
      });
      setDictionary((currentDictionary) => new Map(currentDictionary).set(entry.hanzi, entry));
      setWordRecords((records) => records.some((record) => record.word === updated.word)
        ? records.map((record) => record.word === updated.word ? updated : record)
        : [...records, updated]);
      if (wordModalWordRef.current === entry.hanzi) {
        setWordModalEntry(entry);
        setLexicalStatus('idle');
        setInsightStatus('idle');
        setInsightError('');
      }
    } catch (reason) {
      if (wordModalWordRef.current !== current.hanzi) return;
      setLexicalStatus('error');
      setLexicalError(reason instanceof Error ? reason.message : 'No se pudo generar la ficha léxica.');
    }
  }, [activeSession, aiSecrets.openRouterApiKey, aiSettings, lexicalStatus, wordModalEntry]);

  const playInsightAudio = useCallback(async (blob: Blob, entry: DictionaryEntry, provider = 'audio-guardado') => {
    stopInsightAudio();
    audioRef.current?.pause();
    const url = URL.createObjectURL(blob);
    insightAudioUrlRef.current = url;
    const audio = new Audio(url);
    insightAudioRef.current = audio;
    audio.onended = () => { setInsightAudioStatus('idle'); setCollectionPlayingWord(null); };
    audio.onerror = () => { setInsightAudioStatus('error'); setCollectionPlayingWord(null); };
    await audio.play();
    setInsightAudioStatus('playing');
    setCollectionPlayingWord(entry.hanzi);
    recordInteraction('audio_played', entry, { provider });
  }, [recordInteraction, stopInsightAudio]);

  const handleInsightAudio = useCallback(async () => {
    const entry = wordModalEntry;
    const insight = wordModalInsight;
    if (!entry || !insight || insightAudioStatus === 'loading') return;
    if (insightAudioStatus === 'playing') {
      stopInsightAudio();
      return;
    }
    setInsightAudioStatus('loading');
    setInsightAudioError('');
    try {
      let audio = insight.audio ? await loadInsightAudio(entry.hanzi) : null;
      let nextInsight = insight;
      if (!audio) {
        recordInteraction('audio_requested', entry, { provider: wordTtsPreference });
        const generated = await synthesizeWordInsight(insight, aiSettings, aiSecrets, wordTtsPreference);
        audio = generated.audio;
        nextInsight = {
          ...insight,
          audio: {
            provider: generated.provider,
            voice: generated.voice,
            generatedAt: new Date().toISOString(),
            mimeType: audio.type || 'audio/mpeg',
            characterCount: generated.characterCount,
          },
        };
        await Promise.all([saveInsightAudio(entry.hanzi, audio), saveWordInsight(nextInsight)]);
        if (wordModalWordRef.current !== entry.hanzi) return;
        setWordModalInsight(nextInsight);
        recordInteraction('audio_generated', entry, { provider: generated.provider, model: generated.model });
      }
      await playInsightAudio(audio, entry, nextInsight.audio?.provider);
    } catch (reason) {
      console.warn('[Mo Reader] No se pudo preparar el audio explicativo.', reason);
      if (wordModalWordRef.current === entry.hanzi) {
        setInsightAudioStatus('error');
        setInsightAudioError(reason instanceof Error ? reason.message : 'No se pudo preparar el audio chino.');
      }
    }
  }, [aiSecrets, aiSettings, insightAudioStatus, playInsightAudio, recordInteraction, stopInsightAudio, wordModalEntry, wordModalInsight, wordTtsPreference]);

  const updateWordTtsPreference = useCallback((preference: WordTtsPreference) => {
    setWordTtsPreference(preference);
    localStorage.setItem(WORD_TTS_PREFERENCE_KEY, preference);
  }, []);

  const scheduleSubtitleSizeClose = useCallback(() => {
    if (subtitleSizeTimerRef.current !== null) window.clearTimeout(subtitleSizeTimerRef.current);
    subtitleSizeTimerRef.current = window.setTimeout(() => {
      subtitleSizeTimerRef.current = null;
      setSubtitleSizeOpen(false);
    }, 5000);
  }, []);

  const openSubtitleSizes = useCallback(() => {
    setSubtitleSizeOpen(true);
    scheduleSubtitleSizeClose();
  }, [scheduleSubtitleSizeClose]);

  // A−/A+ en el propio panel de subtítulos. Si está en "Auto", parte del
  // tamaño realmente medido para que el primer clic no dé un salto.
  const adjustSubtitleFont = useCallback((delta: number) => {
    const measured = subtitlePanelRef.current ? Number.parseFloat(getComputedStyle(subtitlePanelRef.current).fontSize) : NaN;
    const fallback = Number.isFinite(measured) ? measured : 22;
    setSubtitleFontSize((current) => stepSubtitleFontSize(current, delta, fallback));
    scheduleSubtitleSizeClose();
  }, []);


  useEffect(() => {
    if (!subtitleSizeOpen) return;
    const onPointerDown = (event: PointerEvent) => {
      if (!subtitleSizeRef.current?.contains(event.target as Node)) {
        setSubtitleSizeOpen(false);
        if (subtitleSizeTimerRef.current !== null) {
          window.clearTimeout(subtitleSizeTimerRef.current);
          subtitleSizeTimerRef.current = null;
        }
      }
    };
    document.addEventListener('pointerdown', onPointerDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
    };
  }, [subtitleSizeOpen]);

  useEffect(() => () => {
    if (subtitleSizeTimerRef.current !== null) window.clearTimeout(subtitleSizeTimerRef.current);
  }, []);

  const openCollectionWord = useCallback((record: WordRecord) => {
    const entry: DictionaryEntry = { hanzi: record.word, pinyin: record.pinyin, meaning: record.meaning, hoverCount: 0, lexicalStatus: record.lexicalStatus };
    presentWordModal(entry, 'replace');
  }, [presentWordModal]);

  const openFreeWord = useCallback((hanzi: string) => {
    const word = hanzi.trim();
    if (!word) return;
    presentWordModal(resolveWordEntry(word), 'replace');
  }, [presentWordModal, resolveWordEntry]);

  const toggleRecordFavorite = useCallback(async (record: WordRecord) => {
    try {
      const updated = await setWordFavorite(record, !record.favorite);
      setWordRecords((current) => current.map((item) => item.word === updated.word ? updated : item));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'No se pudo actualizar el favorito.');
    }
  }, []);

  const toggleModalFavorite = useCallback(async () => {
    const entry = wordModalEntry;
    if (!entry) return;
    const existing = wordRecords.find((record) => record.word === entry.hanzi);
    try {
      const updated = existing
        ? await setWordFavorite(existing, !existing.favorite)
        : await recordWordInteraction({ type: 'favorite_changed', entry, sessionId: activeSession?.id, favorite: true });
      setWordRecords((current) => current.some((record) => record.word === updated.word) ? current.map((record) => record.word === updated.word ? updated : record) : [...current, updated]);
    } catch (reason) {
      setInsightError(reason instanceof Error ? reason.message : 'No se pudo actualizar el favorito.');
    }
  }, [activeSession, wordModalEntry, wordRecords]);

  const organizeCollectionWord = useCallback(async (record: WordRecord, tags: string[], status: WordCollectionStatus) => {
    const updated = await updateWordOrganization(record, tags, status);
    setWordRecords((current) => current.map((item) => item.word === updated.word ? updated : item));
    if (status !== 'active' && collectionPlayingWord === record.word) stopInsightAudio();
  }, [collectionPlayingWord, stopInsightAudio]);

  const deleteCollectionWord = useCallback(async (record: WordRecord) => {
    if (collectionPlayingWord === record.word) stopInsightAudio();
    await deleteWordPermanently(record.word);
    await deleteWordCollocations(record.word);
    await deleteTutorExplanationsForWord(record.word);
    await deleteReferencesForWord(record.word);
    await deleteOrphanedReferenceAudio();
    setReferenceWords((current) => { const next = new Set(current); next.delete(record.word); return next; });
    void loadReferencedWords().then(setReferenceWords).catch(() => undefined);
    setTutorWords((current) => { const next = new Set(current); next.delete(record.word); return next; });
    setWordRecords((current) => current.filter((item) => item.word !== record.word));
    setSrsCards((current) => current.filter((item) => item.word !== record.word));
  }, [collectionPlayingWord, stopInsightAudio]);

  const classifyCollectionWord = useCallback(async (record: WordRecord): Promise<WordRecord> => {
    const insight = await loadWordInsight(record.word);
    if (!insight) throw new Error('Esta palabra todavía no tiene una explicación para clasificar.');
    const entry: DictionaryEntry = { hanzi: record.word, pinyin: record.pinyin, meaning: record.meaning, hoverCount: 0 };
    const enriched = await classifyWordInsight(entry, insight, aiSettings, aiSecrets.openRouterApiKey);
    await saveWordInsight(enriched);
    if (!enriched.linguistics) throw new Error('La clasificación recibida está vacía.');
    const updated = await setWordLinguistics(record, enriched.linguistics);
    setWordRecords((current) => current.map((item) => item.word === updated.word ? updated : item));
    if (wordModalWordRef.current === updated.word) setWordModalInsight(enriched);
    return updated;
  }, [aiSecrets.openRouterApiKey, aiSettings]);

  const toggleCollectionReview = useCallback(async (record: WordRecord) => {
    const current = srsCards.find((card) => card.word === record.word);
    const updated = await setWordReviewActive(record.word, !current?.active);
    setSrsCards((cards) => cards.some((card) => card.word === updated.word) ? cards.map((card) => card.word === updated.word ? updated : card) : [...cards, updated]);
  }, [srsCards]);

  const updateSrsSettings = useCallback((settings: SrsSettings) => {
    setSrsSettings(settings);
    saveSrsSettings(settings);
  }, []);

  const rateReviewCard = useCallback(async (card: SrsCardRecord, rating: SrsRating) => {
    stopInsightAudio();
    const result = await reviewSrsCard(card, rating, srsSettings);
    setSrsCards((cards) => cards.map((item) => item.word === result.card.word ? result.card : item));
  }, [srsSettings, stopInsightAudio]);

  const playCollectionAudio = useCallback(async (record: WordRecord) => {
    if (collectionPlayingWord === record.word) {
      stopInsightAudio();
      return;
    }
    try {
      const audio = await loadInsightAudio(record.word);
      if (!audio) throw new Error('El audio guardado no está disponible.');
      await playInsightAudio(audio, { hanzi: record.word, pinyin: record.pinyin, meaning: record.meaning, hoverCount: 0 });
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'No se pudo reproducir el audio.');
    }
  }, [collectionPlayingWord, playInsightAudio, stopInsightAudio]);

  const playCollectionAudioBlob = useCallback(async (blob: Blob, target: { word: string; type: 'insight' | 'collocation' | 'tutor'; key: string }) => {
    stopInsightAudio();
    const url = URL.createObjectURL(blob);
    collectionListAudioUrlRef.current = url;
    const audio = new Audio(url);
    collectionListAudioRef.current = audio;
    const clear = () => { setCollectionAudio(null); setCollectionPlayingWord(null); };
    audio.onended = clear;
    audio.onerror = clear;
    await audio.play();
    setCollectionAudio(target);
    setCollectionPlayingWord(target.word);
  }, [stopInsightAudio]);

  const playCollectionInsightAudio = useCallback(async (word: string) => {
    if (collectionAudio?.type === 'insight' && collectionAudio.key === word) { stopInsightAudio(); return; }
    try {
      const blob = await loadInsightAudio(word);
      if (!blob) throw new Error('El audio de la definición no está disponible.');
      await playCollectionAudioBlob(blob, { word, type: 'insight', key: word });
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'No se pudo reproducir el audio.');
    }
  }, [collectionAudio, playCollectionAudioBlob, stopInsightAudio]);

  const playCollectionCollocationAudio = useCallback(async (key: string, word: string) => {
    if (collectionAudio?.type === 'collocation' && collectionAudio.key === key) { stopInsightAudio(); return; }
    try {
      const blob = await loadCollocationAudio(key);
      if (!blob) throw new Error('El audio de la combinación no está disponible.');
      await playCollectionAudioBlob(blob, { word, type: 'collocation', key });
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'No se pudo reproducir el audio.');
    }
  }, [collectionAudio, playCollectionAudioBlob, stopInsightAudio]);

  const playCollectionTutorAudio = useCallback(async (key: string, word: string) => {
    if (collectionAudio?.type === 'tutor' && collectionAudio.key === key) { stopInsightAudio(); return; }
    try {
      const blob = await loadTutorAudio(key);
      if (!blob) throw new Error('El audio del tutor no está disponible.');
      await playCollectionAudioBlob(blob, { word, type: 'tutor', key });
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'No se pudo reproducir el audio.');
    }
  }, [collectionAudio, playCollectionAudioBlob, stopInsightAudio]);

  const onWordPressMove = useCallback((pointerId: number, clientX: number, clientY: number) => {
    const gesture = pressGestureRef.current;
    if (!gesture || gesture.pointerId !== pointerId) return;
    if (!exceedsPressMovement(gesture.startX, gesture.startY, clientX, clientY)) return;
    window.clearTimeout(gesture.timer);
    pressGestureRef.current = null;
  }, []);

  const onWordPressEnd = useCallback((pointerId: number) => {
    const gesture = pressGestureRef.current;
    if (!gesture || gesture.pointerId !== pointerId) return;
    window.clearTimeout(gesture.timer);
    pressGestureRef.current = null;
  }, []);

  function renderLibrarySession(session: ReaderSession, depth: number, pathLabel = '') {
    const progress = getProgress(session.id);
    const percent = progress?.duration ? Math.round(progress.currentTime / progress.duration * 100) : 0;
    const derived = isDerivedSessionName(session.name);
    const favorite = favoriteSessionIds.has(session.id);
    const displayName = sessionDisplayName(session.name);
    return (
      <div
        className={`session-row tree-session${activeSession?.id === session.id ? ' active' : ''}${derived ? ' is-derived' : ''}`}
        key={session.id}
        style={{ paddingLeft: `${depth * 14}px` }}
      >
        <button
          className="session-open"
          onClick={() => { setQuery(''); openLibrarySession(session); }}
        >
          <span className="session-main">
            <span className="session-title-line">
              <strong>{displayName}</strong>
              {derived && <span className="session-badge">衍生</span>}
            </span>
            <small>{pathLabel ? `${pathLabel} · ` : ''}{session.translation ? 'ES disponible' : 'Sin traducción'}</small>
          </span>
          <span className="progress-label">{progress?.completed ? '✓' : `${percent}%`}</span>
        </button>
        <button
          className={`session-favorite${favorite ? ' active' : ''}`}
          type="button"
          onClick={(event) => {
            event.stopPropagation();
            toggleSessionFavoriteState(session.id);
          }}
          aria-label={favorite ? 'Quitar de favoritos' : 'Añadir a favoritos'}
          aria-pressed={favorite}
          title={favorite ? 'Quitar de favoritos' : 'Añadir a favoritos'}
        >{favorite ? '★' : '☆'}</button>
      </div>
    );
  }

  function renderLibraryFolder(folder: LibraryTreeFolder, depth: number) {
    const expanded = expandedFolders.has(folder.path);
    const hasChildren = folder.folders.length > 0 || folder.sessions.length > 0;
    return (
      <div className={`tree-folder${depth === 0 ? ' tree-author' : ''}`} key={folder.path}>
        <div className="tree-folder-row" style={{ paddingLeft: `${depth * 14}px` }}>
          {hasChildren ? (
            <button
              className={`tree-toggle${expanded ? ' expanded' : ''}`}
              onClick={() => toggleLibraryFolder(folder.path)}
              aria-label={`${expanded ? 'Contraer' : 'Expandir'} ${folder.name}`}
              aria-expanded={expanded}
            >{expanded ? '▾' : '▸'}</button>
          ) : <span className="tree-toggle is-empty" aria-hidden="true" />}
          <button className="tree-folder-name" onClick={() => enterLibraryFolder(folder.path)}>
            <span>{folder.name}</span>
            <small>{folder.totalSessions}</small>
          </button>
        </div>
        {expanded && (
          <div className="tree-folder-children">
            {folder.folders.map((child) => renderLibraryFolder(child, depth + 1))}
            {folder.sessions.map((session) => renderLibrarySession(session, depth + 1))}
          </div>
        )}
      </div>
    );
  }

  const libraryPanelVisible = screen === 'reader' && libraryOpen;

  return (
    <main className={`app-shell controls-${controlsMode}`}>
      <audio
        ref={audioRef}
        src={objectUrlRef.current ?? undefined}
        preload="metadata"
        onLoadedMetadata={(event) => onAudioMetadata(event.currentTarget)}
        onPlay={() => { playingRef.current = true; setPlaying(true); if ('mediaSession' in navigator) navigator.mediaSession.playbackState = 'playing'; startAnimation(); }}
        onPause={() => { const time = audioRef.current?.currentTime ?? 0; playingRef.current = false; setPlaying(false); if ('mediaSession' in navigator) navigator.mediaSession.playbackState = 'paused'; setCurrentTime(time); synchronizeKaraoke(time); stopAnimation(); stopTranscriptScroll(); persistCurrentProgress(); }}
        onEnded={() => { playingRef.current = false; setPlaying(false); stopAnimation(); stopTranscriptScroll(); persistCurrentProgress(); }}
        onError={() => setError('Chrome no pudo abrir el audio de esta sesión. Comprueba el archivo o su formato.')}
        onSeeked={(event) => { setCurrentTime(event.currentTarget.currentTime); synchronizeKaraoke(event.currentTarget.currentTime); }}
        onTimeUpdate={(event) => updateMediaPosition(event.currentTarget)}
      />
      <input
        ref={fallbackDirectoryInput}
        className="hidden-input"
        type="file"
        multiple
        // React no expone webkitdirectory en sus tipos, pero Chrome Android sí lo utiliza como fallback.
        {...({ webkitdirectory: '', directory: '' } as Record<string, string>)}
        onChange={(event) => event.currentTarget.files && void indexFiles(filesFromInput(event.currentTarget.files))}
      />

      {screen === 'reader' && <header className="topbar">
        <button className="icon-button icon-with-svg" onClick={() => setLibraryOpen(true)} aria-label="Abrir biblioteca"><UiIcon name="menu"/></button>
        <div className="title-block">
          <p className="eyebrow">MO READER</p>
          <h1>{activeSession?.name ?? 'Lector karaoke'}</h1>
        </div>
        <div className="topbar-actions">
          <button
            className={`icon-button favorite-toggle${activeSession && favoriteSessionIds.has(activeSession.id) ? ' active' : ''}`}
            onClick={() => activeSession && toggleSessionFavoriteState(activeSession.id)}
            disabled={!activeSession}
            aria-label={activeSession && favoriteSessionIds.has(activeSession.id) ? 'Quitar de favoritos' : 'Añadir a favoritos'}
            aria-pressed={Boolean(activeSession && favoriteSessionIds.has(activeSession.id))}
            title={activeSession && favoriteSessionIds.has(activeSession.id) ? 'Quitar de favoritos' : 'Añadir a favoritos'}
          >{activeSession && favoriteSessionIds.has(activeSession.id) ? '★' : '☆'}</button>
          <button className={`icon-button icon-with-svg excerpt-mode-button${excerptSelectionMode ? ' active' : ''}`} onClick={excerptSelectionMode ? cancelExcerptSelection : beginExcerptSelection} disabled={!parsed} aria-label={excerptSelectionMode ? 'Cancelar selección de texto' : 'Seleccionar texto'} title={excerptSelectionMode ? 'Cancelar selección' : 'Seleccionar texto'}><UiIcon name="select"/></button>
          <button className="icon-button icon-with-svg" onClick={() => setSessionExportOpen(true)} disabled={!activeSession || !parsed} aria-label="Exportar sesión"><UiIcon name="export"/></button>
          <button className="icon-button icon-with-svg" onClick={openReview} aria-label="Abrir repaso"><UiIcon name="replay"/></button>
          <button className="icon-button icon-with-svg" onClick={openWordCollection} aria-label="Abrir mis palabras"><UiIcon name="collection"/></button>
          <button className="icon-button icon-with-svg" onClick={openAiSettings} aria-label="Abrir IA y voz"><UiIcon name="settings"/></button>
        </div>
      </header>}

      {!libraryPanelVisible && loading && <div className="message">{loading}</div>}
      {!libraryPanelVisible && error && <div className="message error">{error}</div>}
      {!libraryPanelVisible && needsLibraryPermission && <div className="message reconnect-message"><span>Chrome necesita permiso para abrir la biblioteca.</span><button onClick={() => void reconnectDirectory(pendingSession?.id)}>{pendingSession ? 'Abrir sesión' : 'Reconectar'}</button></div>}
      {translationNotice && <div className="message notice" role="status"><span>{translationNotice.message}</span><div className="notice-actions">{translationNotice.action && <button onClick={translationNotice.action.run}>{translationNotice.action.label}</button>}<button className="notice-dismiss" onClick={() => setTranslationNotice(null)} aria-label="Descartar aviso">×</button></div></div>}
      {updateRegistration && <div className="update-banner" role="status"><span>Nueva versión disponible.</span><button onClick={() => void applyUpdate()}>Actualizar ahora</button></div>}
      {showBackupReminder && <div className="backup-reminder" role="status"><span>Tienes cambios sin respaldar. El audio TTS cuesta créditos; guarda un backup.</span><button onClick={() => { setBackupReminderDismissed(true); openAiSettings(); }}>Hacer backup</button><button className="backup-reminder-dismiss" onClick={() => setBackupReminderDismissed(true)} aria-label="Descartar aviso">×</button></div>}

      {screen === 'reader' && libraryOpen && (
        <div className="panel-backdrop" onClick={() => setLibraryOpen(false)}>
          <aside className="library-panel" onClick={(event) => event.stopPropagation()}>
            <div className="panel-header">
              <div><p className="eyebrow">BIBLIOTECA</p><h2>{sessions.length} sesiones</h2></div>
              <div className="panel-header-actions">
                <button className="icon-button icon-with-svg" onClick={openInteract} aria-label="Abrir Interact" title="Interact"><UiIcon name="chat"/></button>
                <button className="icon-button icon-with-svg" onClick={() => setScreen('explanations')} aria-label="Abrir explicaciones guardadas"><UiIcon name="explanation"/></button>
                <button className="icon-button icon-with-svg" onClick={openAiSettings} aria-label="Configurar IA y voz"><UiIcon name="settings"/></button>
                <button className="icon-button" onClick={() => setLibraryOpen(false)} aria-label="Cerrar">×</button>
              </div>
            </div>
            <div className="library-status" aria-live="polite">
              {loading && <div className="library-status-line"><strong>{loading}</strong>{libraryProgress && <small>{libraryProgress.directories} carpetas · {libraryProgress.files} archivos</small>}</div>}
              {error && <div className="message error">{error}</div>}
              {needsLibraryPermission && (
                <div className="library-permission-card">
                  <strong>{sessions.length > 0 ? 'Biblioteca lista; falta permiso para abrir sesiones' : 'Chrome necesita permiso para leer la biblioteca'}</strong>
                  <p>{pendingSession ? <>Sesión pendiente: <strong>{pendingSession.name}</strong>. Reconectá la carpeta y se abrirá.</> : 'La lista recordada sigue visible. Reconectá la carpeta para abrir sus sesiones.'}</p>
                  <div className="library-permission-actions">
                    <button className="primary-action" onClick={() => void reconnectDirectory(pendingSession?.id)}>{pendingSession ? 'Abrir sesión' : 'Reconectar'}</button>
                    <button className="library-refresh" onClick={() => void chooseDirectory(pendingSession?.id)}>Elegir otra carpeta</button>
                  </div>
                </div>
              )}
              {libraryNotice && <div className="library-notice" role="status">{libraryNotice}</div>}
            </div>
            {sessions.length === 0 ? (
              <div className="library-empty">
                <span className="welcome-icon">听</span>
                <h3>Conecta tu biblioteca</h3>
                <p>Seleccioná la carpeta que contiene tus bibliotecas o directamente <strong>sessions</strong>.</p>
                <button className="primary-action" onClick={() => void chooseDirectory()}>Seleccionar carpeta</button>
              </div>
            ) : (
              <>
                <div className="library-modes" role="group" aria-label="Vista de la biblioteca">
                  <button
                    className={`library-mode${libraryMode === 'tree' ? ' active' : ''}`}
                    onClick={() => { setLibraryMode('tree'); setQuery(''); }}
                    aria-pressed={libraryMode === 'tree'}
                  >Árbol</button>
                  <button
                    className={`library-mode${libraryMode === 'recent' ? ' active' : ''}`}
                    onClick={() => { setLibraryMode('recent'); setQuery(''); }}
                    aria-pressed={libraryMode === 'recent'}
                  >Recientes{recentSessions.length ? <span>{recentSessions.length}</span> : null}</button>
                  <button
                    className={`library-mode${libraryMode === 'favorites' ? ' active' : ''}`}
                    onClick={() => { setLibraryMode('favorites'); setQuery(''); }}
                    aria-pressed={libraryMode === 'favorites'}
                  ><span className="mode-star" aria-hidden="true">★</span> Favoritos{favoriteSessionList.length ? <span>{favoriteSessionList.length}</span> : null}</button>
                </div>
                <input className="search-input" type="search" placeholder="Buscar autor o sesión…" value={query} onChange={(event) => setQuery(event.currentTarget.value)} />
                {query.trim() ? (
                  <div className="library-search-results">
                    {searchResults && (searchResults.folders.length > 0 || searchResults.sessions.length > 0) ? (
                      <>
                        {searchResults.folders.map((folder) => (
                          <button className="search-result-folder" key={`folder:${folder.path}`} onClick={() => enterLibraryFolder(folder.path)}>
                            <strong>{folder.name}</strong>
                            <small>{folder.path} · {folder.totalSessions} {folder.totalSessions === 1 ? 'sesión' : 'sesiones'}</small>
                          </button>
                        ))}
                        {searchResults.sessions.map(({ folder, session }) => renderLibrarySession(session, 0, folder.path))}
                      </>
                    ) : (
                      <p className="library-search-empty">No se encontraron autores ni sesiones.</p>
                    )}
                  </div>
                ) : libraryMode === 'recent' ? (
                  <div className="library-flat-list">
                    {recentSessions.length ? recentSessions.map((session) => renderLibrarySession(session, 0, session.category)) : (
                      <p className="library-tree-empty">Todavía no abriste ninguna sesión.</p>
                    )}
                  </div>
                ) : libraryMode === 'favorites' ? (
                  <div className="library-flat-list">
                    {favoriteSessionList.length ? favoriteSessionList.map((session) => renderLibrarySession(session, 0, session.category)) : (
                      <p className="library-tree-empty">Todavía no marcaste sesiones con ★.<br />Tocá la estrella de una sesión para verla acá.</p>
                    )}
                  </div>
                ) : (
                  <>
                    <nav className="library-breadcrumb" aria-label="Ruta de la biblioteca">
                      <button className="breadcrumb-back" onClick={goBackLibraryFolder} disabled={!treeCurrentPath} aria-label="Subir un nivel">←</button>
                      {breadcrumbs.map((crumb, index) => (
                        <span className="breadcrumb-crumb" key={crumb.path || 'root'}>
                          {index > 0 && <span className="breadcrumb-sep" aria-hidden="true">›</span>}
                          <button
                            className={index === breadcrumbs.length - 1 ? 'active' : ''}
                            onClick={() => goToLibraryCrumb(crumb.path)}
                          >{index === 0 ? (libraryRootName || 'Biblioteca') : crumb.name}</button>
                        </span>
                      ))}
                    </nav>
                    <div className="library-tree">
                      {currentFolder.folders.map((folder) => renderLibraryFolder(folder, 0))}
                      {currentFolder.sessions.map((session) => renderLibrarySession(session, 0))}
                      {currentFolder.folders.length === 0 && currentFolder.sessions.length === 0 && (
                        <p className="library-tree-empty">Esta carpeta no tiene sesiones.</p>
                      )}
                    </div>
                  </>
                )}
              </>
            )}
            {sessions.length > 0 && (
              <div className="library-tools">
                <button
                  className="library-tools-toggle"
                  type="button"
                  onClick={() => setLibraryToolsOpen((open) => !open)}
                  aria-expanded={libraryToolsOpen}
                  aria-controls="library-tools-panel"
                  title={libraryToolsOpen ? 'Ocultar acciones de la biblioteca' : 'Mostrar acciones de la biblioteca'}
                >
                  <span className="library-tools-rule" aria-hidden="true" />
                  <span className="library-tools-label">Acciones de la biblioteca<UiIcon name="chevron"/></span>
                  <span className="library-tools-rule" aria-hidden="true" />
                </button>
                <div className="library-actions" id="library-tools-panel" hidden={!libraryToolsOpen}>
                  <button className="library-refresh" onClick={() => setUploadedAudioOpen(true)}>Crear desde audio existente</button>
                  <button className="library-refresh" onClick={() => void refreshCurrentDirectory()}>Releer carpeta actual</button>
                  <button className="library-refresh" onClick={() => void chooseDirectory()}>Elegir biblioteca o tema</button>
                  <button className="library-refresh library-reset" onClick={() => void resetLibraryConnection()}>Reiniciar conexión de biblioteca</button>
                </div>
              </div>
            )}
          </aside>
        </div>
      )}

      {screen === 'session-listening' && activeSession ? (
        <ListeningScreen key={activeSession.id} records={wordRecords} loading={wordRecordsLoading} onBack={() => { setScreen('reader'); setLibraryOpen(true); }} onSwitchCards={() => undefined} onLoadAudio={loadInsightAudio} sessionContext={{ id: activeSession.id, name: activeSession.name, records: sessionPreviewRecords, onContinue: () => setScreen('reader') }} />
      ) : screen === 'review' ? (
        <SrsReviewScreen cards={srsCards} records={wordRecords} settings={srsSettings} loading={srsLoading || wordRecordsLoading} playingWord={collectionPlayingWord} collocationFavoriteWords={favoriteWords} onBack={closeReview} onSettingsChange={updateSrsSettings} onLoadInsight={loadWordInsight} onRate={rateReviewCard} onPlay={(record) => void playCollectionAudio(record)} onLoadAudio={loadInsightAudio} onLoadCollocationAudio={loadCollocationAudio} onCollocationPlayed={(key) => void recordCollocationPlayed(key)} onLoadTutorAudio={loadTutorAudio} />
      ) : screen === 'words' ? (
        <WordCollectionScreen records={wordRecords} reviewWords={new Set(srsCards.filter((card) => card.active).map((card) => card.word))} referenceWords={referenceWords} tutorWords={tutorWords} collocationAudioWords={collocationAudioWords} tutorAudioWords={tutorAudioWords} collectionAudio={collectionAudio} loading={wordRecordsLoading} playingWord={collectionPlayingWord} canClassify={Boolean(aiSecrets.openRouterApiKey.trim())} onBack={closeWordCollection} onOpen={openCollectionWord} onConsultWord={openFreeWord} onToggleFavorite={toggleRecordFavorite} onPlayInsightAudio={(word) => void playCollectionInsightAudio(word)} onPlayCollocationAudio={(key, word) => void playCollectionCollocationAudio(key, word)} onPlayTutorAudio={(key, word) => void playCollectionTutorAudio(key, word)} onUpdateOrganization={organizeCollectionWord} onDelete={deleteCollectionWord} onClassify={classifyCollectionWord} onToggleReview={toggleCollectionReview} onCreateMission={() => setReusePackageSource('collection')} />
      ) : screen === 'interact' ? (
        <InteractScreen
          records={wordRecords}
          dictionary={effectiveDictionary}
          dueWords={new Set(srsCards.filter((card) => card.active).map((card) => card.word))}
          settings={aiSettings}
          secrets={aiSecrets}
          onBack={closeInteract}
          onOpenWord={openFreeWord}
          onOpenSettings={openAiSettings}
        />
      ) : screen === 'explanations' ? (
        <ContextualExplanationScreen refreshToken={contextualLibraryRevision} onBack={() => { setScreen('reader'); setLibraryOpen(true); }} onOpen={openSavedContextualExplanation} />
      ) : !parsed ? (
        <section className="welcome-card"><span className="welcome-icon">读</span><h2>Tu biblioteca aparecerá aquí</h2><p>Después de seleccionar una sesión podrás leer el texto sincronizado y ver sus subtítulos.</p></section>
      ) : (
        <>
          <div className="reading-workspace">
          <section className="reader-stage" data-tones={showTones ? 'on' : 'off'} style={{ '--reader-font-size': `${fontSize}px`, '--reader-font-family': fontFamily } as React.CSSProperties}>
            <div className={`reader-hud-slot${displayedHudEntry ? ' has-content' : ''}`} aria-live="polite">
              {excerptSelectionMode ? <aside className="excerpt-selection-bar"><div><strong>Seleccionar texto</strong><span>{excerptSelectionStatus}</span></div><button type="button" disabled={excerptSelectionStart === null || excerptSelectionEnd === null} onClick={() => void copyExcerptSelection()}>Copiar</button><button type="button" disabled={!excerptSelectionText} onClick={() => setContextualExplanationOpen(true)}>Explicar</button><button type="button" onClick={cancelExcerptSelection}>Cancelar</button></aside> : <aside className="reader-hud" title={displayedHudEntry?.entry.meaning}>
                <div className={`reader-hud-content${hudFading || !displayedHudEntry ? ' is-fading' : ''}`} aria-hidden={!displayedHudEntry}>
                  <strong>{displayedHudEntry?.entry.hanzi ?? '\u00a0'}</strong>
                  <span className="hud-pinyin">{displayedHudEntry?.entry.pinyin ?? '\u00a0'}</span>
                  <span className="hud-meaning">{displayedHudEntry ? firstMeanings(displayedHudEntry.entry.meaning) : '\u00a0'}</span>
                </div>
              </aside>}
            </div>
            <div className="transcript" ref={transcriptRef} aria-label="Transcripción china">
              <Transcript
                words={parsed.words}
                renderedWordCount={renderedWordCount}
                window={transcriptWindow}
                savedWords={savedWords}
                tutorWords={activeTutorWords}
                tutorAudioWords={activeTutorAudioWords}
                showSavedWords={showSavedWords}
                showTones={showTones}
                lexiconPinyin={lexiconPinyin}
                selectionMode={excerptSelectionMode}
                selectionStart={excerptSelectionStart}
                selectionEnd={excerptSelectionEnd}
                wordRefs={wordRefs}
                onSingleTap={onWordSingleTap}
                onDoubleTap={onWordDoubleTap}
                onPressStart={onWordPressStart}
                onPressMove={onWordPressMove}
                onPressEnd={onWordPressEnd}
              />
            </div>
            <div className={`subtitle-slot${showSubtitles ? '' : ' hidden'}`}>
              <aside className="subtitle-panel" aria-live="polite" ref={subtitlePanelRef}>
                {activeSegment?.translation ?? (hasUsableTranslation ? 'Esperando reproducción…' : translationStatus ? <><button type="button" disabled>{translationStatus}</button><button type="button" onClick={() => translationAbortRef.current?.abort()}>Pausar</button></> : <button type="button" onClick={() => void generateActiveSessionTranslation()}>{translationResumeProgress ? `Continuar traducción · ${translationResumeProgress.completed}/${translationResumeProgress.total}` : 'Traducir'}</button>)}
                <div className="subtitle-size-footer" ref={subtitleSizeRef}>
                  {hasUsableTranslation && (
                    <button
                      type="button"
                      className="subtitle-retranslate"
                      aria-label="Borrar la traducción guardada y volver a traducir"
                      title="Volver a traducir (borra la copia local)"
                      onClick={() => void resetActiveSessionTranslation()}
                    >↻</button>
                  )}
                  {subtitleSizeOpen ? (
                    <div className="subtitle-size-controls" role="group" aria-label="Tamaño de los subtítulos">
                      <button type="button" onClick={() => adjustSubtitleFont(-2)} aria-label="Reducir el tamaño de los subtítulos">A−</button>
                      <output aria-live="polite">{subtitleFontSize === AUTO_SUBTITLE_FONT_SIZE ? 'Auto' : `${subtitleFontSize} px`}</output>
                      <button type="button" onClick={() => adjustSubtitleFont(2)} aria-label="Aumentar el tamaño de los subtítulos">A+</button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      className="subtitle-size-toggle"
                      aria-expanded={false}
                      aria-label="Ajustar el tamaño de los subtítulos"
                      onClick={() => openSubtitleSizes()}
                    >Aa</button>
                  )}
                </div>
              </aside>
            </div>
          </section>

          {controlsMode !== 'hidden' ? <section className="controls" aria-label="Controles de reproducción">
            <div className="controls-rail">
              <button className="controls-grip" onClick={() => setControlsMode(controlsMode === 'expanded' ? 'compact' : 'expanded')} aria-label={controlsMode === 'expanded' ? 'Contraer controles' : 'Expandir controles'}><span /></button>
              <button className="controls-hide-icon" onClick={() => setControlsMode('hidden')} aria-label="Ocultar controles">⌄</button>
            </div>
            <div className="primary-controls"><button onClick={() => jumpWords(-4)}>−4</button><button className="play-button" onClick={togglePlayback}>{playing ? 'Pausa' : 'Play'}</button><button onClick={() => jumpWords(4)}>+4</button></div>
            <PlaybackTimeline audioRef={audioRef} duration={duration} playing={playing} position={currentTime} onSeek={seekTo} />
            {controlsMode === 'expanded' && <div className="secondary-controls">
              <label>Velocidad<select value={speed} onChange={(event) => { const value = normalizePlaybackSpeed(Number(event.currentTarget.value)); setSpeed(value); if (audioRef.current) audioRef.current.playbackRate = value; }}>{PLAYBACK_SPEEDS.map((value) => <option value={value} key={value}>{value}×</option>)}</select></label>
              <label>Volumen<input type="range" min="0" max="1" step="0.05" value={volume} onChange={(event) => { const value = Number(event.currentTarget.value); setVolume(value); if (audioRef.current) audioRef.current.volume = value; }}/></label>
              <label>Texto<input type="range" min="20" max="60" step="1" value={fontSize} onChange={(event) => setFontSize(Number(event.currentTarget.value))}/></label>
              <label>Fuente<select value={fontFamily} onChange={(event) => setFontFamily(event.currentTarget.value)}>{READER_FONTS.map(([value, label]) => <option value={value} key={value}>{label}</option>)}</select></label>
              <label>Tema<select value={theme} onChange={(event) => setTheme(event.currentTarget.value)}><option value="sage-mist">Sage Mist</option><option value="sage-mist-dark">Sage Mist Dark</option><option value="germany">Germany</option><option value="germany-dark">Germany Dark</option><option value="ember-sand">Ember Sand</option><option value="ember-sand-dark">Ember Sand Dark</option><option value="tidal-blue">Tidal Blue</option><option value="tidal-blue-dark">Tidal Blue Dark</option><option value="basalt-mint">Basalt Mint</option><option value="basalt-mint-dark">Basalt Mint Dark</option><option value="autumn">Autumn</option><option value="autumn-dark">Autumn Dark</option><option value="amber">Amber</option><option value="amber-dark">Amber Dark</option></select></label>
              <label>Efectos<select value={effects} onChange={(event) => setEffects(event.currentTarget.value)}><option value="full">Inmersivo</option><option value="reduced">Fluido</option></select></label>
              <label>Temporizador<select value={sleepMinutes} onChange={(event) => setSleepTimer(Number(event.currentTarget.value))}><option value="0">Apagado</option><option value="5">5 min</option><option value="10">10 min</option><option value="15">15 min</option><option value="30">30 min</option><option value="45">45 min</option><option value="60">60 min</option></select></label>
              <button className={showSubtitles ? 'toggle active' : 'toggle'} onClick={() => setShowSubtitles((value) => !value)}>Subtítulos</button>
              <button className={showSavedWords ? 'toggle active saved-words-toggle' : 'toggle saved-words-toggle'} aria-pressed={showSavedWords} onClick={() => setShowSavedWords((value) => !value)}>Palabras</button>
              <button className={showTones ? 'toggle active tones-toggle' : 'toggle tones-toggle'} aria-pressed={showTones} onClick={() => setShowTones((value) => !value)}>Tonos</button>
            </div>}
          </section> : <button className="controls-reveal" onClick={() => setControlsMode('compact')} aria-label="Mostrar controles"><span /></button>}
          </div>
          <KaraokePerformanceMonitor playing={playing} renderedWords={transcriptWindow ? transcriptWindow.end - transcriptWindow.start : renderedWordCount} />
          {parsed.warnings.length > 0 && <details className="warnings"><summary>Diagnóstico ({parsed.warnings.length})</summary><ul>{parsed.warnings.map((warning) => <li key={warning}>{warning}</li>)}</ul></details>}
        </>
      )}
      <Suspense fallback={null}>
      {wordModalEntry && <WordDetailsModal entry={wordModalEntry} savedWords={savedWords} insight={wordModalInsight} wordTrail={wordModalTrail} characterMatches={wordModalCharacterMatches} onTrailSelect={goToWordModalTrail} onOpenRelatedWord={openRelatedWordModal} insightStatus={insightStatus} insightError={insightError} lexicalStatus={lexicalStatus} lexicalError={lexicalError} audioStatus={insightAudioStatus} audioError={insightAudioError} canGenerate={Boolean(aiSecrets.openRouterApiKey.trim())} favorite={wordRecords.find((record) => record.word === wordModalEntry.hanzi)?.favorite ?? false} fontFamily={fontFamily} wordTtsPreference={wordTtsPreference} wordTtsVoice={wordTtsPreference === 'azure-speech' ? aiSettings.azureVoice : wordTtsPreference === 'elevenlabs' ? (aiSettings.elevenLabsVoiceName || 'ElevenLabs') : 'Automático'} references={sortedReferences} referencesStatus={referencesStatus} referencesError={referencesError} referencesProgress={referencesProgress} referencesLimitReached={referencesLimitReached} referencesVisibleCount={referencesVisibleCount} referencesLibraryAvailable={sessions.length > 0} availableSessionIds={availableSessionIds} playingReferenceId={playingReferenceId} referenceAudioStatus={referenceAudioStatus} referenceAudioError={referenceAudioError} canGenerateReferenceAudio={canSynthesizeWithFallback(aiSettings, aiSecrets)} onWordTtsPreferenceChange={updateWordTtsPreference} onClose={closeWordModal} onOpenSettings={openAiSettings} onGenerateLexical={() => void generateCurrentLexicalEntry()} onGenerate={() => void generateCurrentInsight()} onAudioAction={() => void handleInsightAudio()} onToggleFavorite={() => void toggleModalFavorite()} onRequestReferences={requestReferences} onContinueReferences={continueReferences} onShowMoreReferences={showMoreReferences} onPlayReference={playReferenceAudio} onOpenReferenceInReader={openReferenceInReader} onGenerateReferenceAudio={(reference) => void generateReferenceTts(reference)} tutorRecord={tutorRecord} tutorStatus={tutorStatus} tutorError={tutorError} tutorAudioStatus={tutorAudioStatus} tutorAudioError={tutorAudioError} tutorSuggestions={tutorSuggestions} canGenerateTutor={Boolean(aiSecrets.openRouterApiKey.trim())} canSynthesizeTutorAudio={canSynthesizeWithFallback(aiSettings, aiSecrets)} onGenerateTutor={(words, question) => void generateCurrentTutor(words, question)} onTutorAudioAction={() => void handleTutorAudio()} onTutorImportAudio={(file) => void importTutorAudio(file)} onTutorToggleFavorite={() => void toggleCurrentTutorFavorite()} />}
      {sessionExportOpen && activeSession && parsed && <SessionExportModal sessionName={activeSession.name} parsed={parsed} dictionary={effectiveDictionary} onCreateMission={() => { setSessionExportOpen(false); setReusePackageSource('session'); }} onClose={() => setSessionExportOpen(false)} />}
      {reusePackageSource && <ReusePackageModal records={wordRecords} reviewWords={new Set(srsCards.filter((card) => card.active).map((card) => card.word))} parsed={parsed ?? undefined} sessionName={activeSession?.name} initialScope={reusePackageSource} onClose={() => setReusePackageSource(null)} onGenerateSession={generateDerivedSession} />}
      {textReviewRequest && <GeneratedTextReviewModal text={textReviewRequest.text} model={textReviewRequest.model} onCancel={closeGeneratedTextReview} onAccept={acceptGeneratedTextReview} />}
      {uploadedAudioOpen && <UploadedAudioSessionModal onClose={() => setUploadedAudioOpen(false)} onCreate={createSessionFromUploadedAudio} />}
      {contextualExplanationOpen && savedContextualExplanation ? <ContextualExplanationModal fragment={savedContextualExplanation.fragment} words={[]} canGenerate={false} canSynthesizeAudio={canSynthesizeWithFallback(aiSettings, aiSecrets)} onGenerate={async () => savedContextualExplanation} onLoadSaved={async () => savedContextualExplanation} onLoadAudio={loadSavedContextualAudio} onGenerateAudio={generateSavedContextualAudio} onAudioPlayed={recordContextualAudioPlayed} initialResult={savedContextualExplanation} readOnly onOpenSettings={openAiSettings} onClose={() => { setContextualExplanationOpen(false); setSavedContextualExplanation(null); }} /> : contextualExplanationOpen && excerptSelectionText && <ContextualExplanationModal fragment={excerptSelectionText} words={excerptSelectionWords} modelLabel={getTextModel(aiSettings.openRouterContextModel)?.label ?? aiSettings.openRouterContextModel} canGenerate={Boolean(aiSecrets.openRouterApiKey.trim())} canSynthesizeAudio={canSynthesizeWithFallback(aiSettings, aiSecrets)} onGenerate={explainExcerptSelection} onLoadSaved={loadSavedExcerptExplanation} onLoadAudio={loadSavedContextualAudio} onGenerateAudio={generateSavedContextualAudio} onAudioPlayed={recordContextualAudioPlayed} onOpenSettings={() => { setContextualExplanationOpen(false); openAiSettings(); }} onClose={() => setContextualExplanationOpen(false)} />}
      {aiSettingsOpen && <AiSettingsModal initialSettings={aiSettings} initialSecrets={aiSecrets} initialSecretsSavedAt={aiSecretsSavedAt} secretsError={aiSecretsError} initialSessionListeningPreview={sessionListeningPreview} dictionary={effectiveDictionary} subtitleColor={subtitleColor} onSubtitleColorChange={setSubtitleColor} subtitleFontSize={subtitleFontSize} onSubtitleFontSizeChange={setSubtitleFontSize} onClose={() => setAiSettingsOpen(false)} onSave={saveAiConfiguration} onClearSecrets={clearAiConfiguration} onRetrySecrets={() => void reloadAiSecrets()} onDataRestored={refreshRestoredWordInsight} />}
      </Suspense>
    </main>
  );
}
