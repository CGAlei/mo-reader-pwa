import type { LibraryFile, LibraryIssue, LibraryScanResult, ReaderSession } from './models';

const AUDIO_EXTENSION = /\.(mp3|m4a|wav)$/i;
const MAIN_JSON = /\.json$/i;
const TRANSLATION_JSON = /\.es\.json$/i;
const LEXICON_FILE = /(^|\/)dictionary\/(lexicon-(core|local)\.v1\.jsonl|maindata\.json)$/i;

function normalizePath(path: string): string {
  return path.replace(/\\/g, '/').replace(/^\.\//, '').replace(/\/{2,}/g, '/');
}

function directoryName(path: string): string {
  const normalized = normalizePath(path);
  const lastSlash = normalized.lastIndexOf('/');
  return lastSlash < 0 ? '' : normalized.slice(0, lastSlash);
}

function fileName(path: string): string {
  return normalizePath(path).split('/').at(-1) ?? path;
}

function stem(path: string): string {
  return fileName(path).replace(/\.es\.json$/i, '').replace(/\.(json|mp3|m4a|wav)$/i, '');
}

function displayCategory(folderPath: string): string {
  const parts = normalizePath(folderPath).split('/').filter(Boolean);
  const sessionsIndex = parts.lastIndexOf('sessions');
  if (sessionsIndex >= 0 && parts[sessionsIndex + 1]) return parts[sessionsIndex + 1];
  return parts.length >= 2 ? parts.at(-2)! : 'Sin categoría';
}

function stableId(folderPath: string, name: string): string {
  return `${normalizePath(folderPath).toLocaleLowerCase()}::${name.toLocaleLowerCase()}`;
}

export function scanLibraryFiles(inputFiles: readonly LibraryFile[]): LibraryScanResult {
  const files = inputFiles.map((entry) => ({ ...entry, path: normalizePath(entry.path) }));
  const issues: LibraryIssue[] = [];
  const sessions: ReaderSession[] = [];
  const dictionaries = [
    ...files.filter(({ path }) => /(^|\/)maindata\.json$/i.test(path)),
    ...files.filter(({ path }) => /(^|\/)dictionary\/lexicon-core\.v1\.jsonl$/i.test(path)),
    ...files.filter(({ path }) => /(^|\/)dictionary\/lexicon-local\.v1\.jsonl$/i.test(path)),
  ];
  const dictionary = dictionaries.at(-1);

  const grouped = new Map<string, LibraryFile[]>();
  for (const item of files) {
    if (!AUDIO_EXTENSION.test(item.path) && !MAIN_JSON.test(item.path)) continue;
    if (/temp_asr_/i.test(item.path) || LEXICON_FILE.test(item.path) || /maindata\.json$/i.test(item.path)) continue;
    const folder = directoryName(item.path);
    const group = grouped.get(folder) ?? [];
    group.push(item);
    grouped.set(folder, group);
  }

  for (const [folderPath, folderFiles] of grouped) {
    const audios = folderFiles.filter(({ path }) => AUDIO_EXTENSION.test(path));
    const mainJson = folderFiles.filter(({ path }) => MAIN_JSON.test(path) && !TRANSLATION_JSON.test(path));
    const translations = folderFiles.filter(({ path }) => TRANSLATION_JSON.test(path));
    const audioByStem = new Map(audios.map((item) => [stem(item.path), item]));
    const jsonByStem = new Map(mainJson.map((item) => [stem(item.path), item]));
    const translationByStem = new Map(translations.map((item) => [stem(item.path), item]));
    const names = new Set([...audioByStem.keys(), ...jsonByStem.keys()]);

    for (const name of names) {
      const audio = audioByStem.get(name);
      const transcript = jsonByStem.get(name);
      if (!audio || !transcript) {
        issues.push({
          folderPath,
          severity: 'error',
          message: audio ? `Falta el JSON principal para "${name}".` : `Falta el audio para "${name}".`,
        });
        continue;
      }
      sessions.push({
        id: stableId(folderPath, name),
        category: displayCategory(folderPath),
        name,
        folderPath,
        audio,
        transcript,
        translation: translationByStem.get(name),
      });
    }

    for (const [name] of translationByStem) {
      if (!jsonByStem.has(name)) {
        issues.push({ folderPath, severity: 'warning', message: `Traducción sin JSON principal para "${name}".` });
      }
    }
  }

  sessions.sort((a, b) => a.category.localeCompare(b.category) || a.name.localeCompare(b.name));
  if (!dictionary) {
    issues.push({ folderPath: 'dictionary', severity: 'info', message: 'No se encontró un léxico compatible; el lector funcionará y permitirá generar fichas bajo demanda.' });
  }
  return { sessions, dictionaries, dictionary, issues };
}
