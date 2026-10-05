interface MediaSessionOptions {
  title: string;
  category: string;
  audio: HTMLAudioElement;
  onSeekWords: (offset: number) => void;
}

export function configureMediaSession({ title, category, audio, onSeekWords }: MediaSessionOptions): void {
  if (!('mediaSession' in navigator)) return;

  navigator.mediaSession.metadata = new MediaMetadata({
    title,
    artist: 'Mo Reader',
    album: category,
    artwork: [
      { src: '/icons/mo-reader-192.png', sizes: '192x192', type: 'image/png' },
      { src: '/icons/mo-reader-512.png', sizes: '512x512', type: 'image/png' },
    ],
  });

  const handlers: Array<[MediaSessionAction, MediaSessionActionHandler]> = [
    ['play', () => void audio.play().catch(() => undefined)],
    ['pause', () => audio.pause()],
    ['seekbackward', () => onSeekWords(-4)],
    ['seekforward', () => onSeekWords(4)],
    ['seekto', (details) => {
      if (details.seekTime !== undefined) audio.currentTime = details.seekTime;
    }],
  ];

  for (const [action, handler] of handlers) {
    try { navigator.mediaSession.setActionHandler(action, handler); } catch { /* Unsupported action. */ }
  }
}

export function updateMediaPosition(audio: HTMLAudioElement): void {
  if (!('mediaSession' in navigator) || !('setPositionState' in navigator.mediaSession)) return;
  if (!Number.isFinite(audio.duration) || audio.duration <= 0) return;
  try {
    navigator.mediaSession.setPositionState({
      duration: audio.duration,
      playbackRate: audio.playbackRate,
      position: Math.min(audio.currentTime, audio.duration),
    });
  } catch { /* Invalid transient media state. */ }
}

interface ListeningMediaSessionOptions {
  title: string;
  pinyin: string;
  meaning: string;
  audio: HTMLAudioElement;
  onNext(): void;
  onPrevious(): void;
}

export function configureListeningMediaSession({ title, pinyin, meaning, audio, onNext, onPrevious }: ListeningMediaSessionOptions): void {
  if (!('mediaSession' in navigator)) return;
  navigator.mediaSession.metadata = new MediaMetadata({
    title,
    artist: pinyin || 'Mo Reader',
    album: meaning || 'Escucha',
    artwork: [
      { src: '/icons/mo-reader-192.png', sizes: '192x192', type: 'image/png' },
      { src: '/icons/mo-reader-512.png', sizes: '512x512', type: 'image/png' },
    ],
  });
  const handlers: Array<[MediaSessionAction, MediaSessionActionHandler]> = [
    ['play', () => void audio.play().catch(() => undefined)],
    ['pause', () => audio.pause()],
    ['nexttrack', onNext],
    ['previoustrack', onPrevious],
  ];
  for (const [action, handler] of handlers) {
    try { navigator.mediaSession.setActionHandler(action, handler); } catch { /* Unsupported action. */ }
  }
}

export function clearListeningMediaSession(): void {
  if (!('mediaSession' in navigator)) return;
  for (const action of ['play', 'pause', 'nexttrack', 'previoustrack'] as MediaSessionAction[]) {
    try { navigator.mediaSession.setActionHandler(action, null); } catch { /* Unsupported action. */ }
  }
}
