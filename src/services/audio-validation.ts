function waitForMediaEvent(audio: HTMLAudioElement, success: string, timeoutMs: number): Promise<void> {
  return new Promise((resolve, reject) => {
    const timeout = window.setTimeout(() => finish(new Error('El MP3 tardó demasiado en responder.')), timeoutMs);
    const onSuccess = () => finish();
    const onError = () => finish(new Error('Chrome no pudo decodificar correctamente este MP3.'));
    const finish = (error?: Error) => {
      window.clearTimeout(timeout);
      audio.removeEventListener(success, onSuccess);
      audio.removeEventListener('error', onError);
      error ? reject(error) : resolve();
    };
    audio.addEventListener(success, onSuccess, { once: true });
    audio.addEventListener('error', onError, { once: true });
  });
}

export async function validateUploadedSessionAudio(audioFile: File): Promise<{ duration: number }> {
  if (audioFile.size < 256) throw new Error('El MP3 está vacío o incompleto.');
  const url = URL.createObjectURL(audioFile);
  const audio = document.createElement('audio');
  audio.preload = 'auto';
  try {
    const metadata = waitForMediaEvent(audio, 'loadedmetadata', 10_000);
    audio.src = url;
    audio.load();
    await metadata;
    const duration = audio.duration;
    if (!Number.isFinite(duration) || duration <= 0) throw new Error('El MP3 no informa una duración válida.');

    for (const ratio of [0.25, 0.5, 0.75]) {
      const target = duration * ratio;
      const seeked = waitForMediaEvent(audio, 'seeked', 5_000);
      audio.currentTime = target;
      await seeked;
      if (Math.abs(audio.currentTime - target) > 1.5) throw new Error('El MP3 no permite saltos precisos y podría perder sincronía.');
    }
    return { duration };
  } finally {
    audio.removeAttribute('src');
    audio.load();
    URL.revokeObjectURL(url);
  }
}
