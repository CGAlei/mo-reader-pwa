export interface WordTiming {
  text: string;
  start: number;
  end: number;
}

export interface SubtitleSegment {
  text: string;
  translation?: string;
  start: number;
  end: number;
}

export interface ParsedSession {
  words: WordTiming[];
  segments: SubtitleSegment[];
  warnings: string[];
}

export interface DictionaryEntry {
  hanzi: string;
  pinyin: string;
  meaning: string;
  hoverCount: number;
  lexicalStatus?: 'reviewed' | 'provisional';
  lexicalSource?: {
    kind: 'legacy' | 'llm' | 'manual';
    provider?: string;
    model?: string;
  };
}

export type DictionaryIndex = Map<string, DictionaryEntry>;

export interface LibraryFile {
  path: string;
  file?: File;
  handle?: {
    getFile(): Promise<File>;
  };
}

export interface ReaderSession {
  id: string;
  category: string;
  name: string;
  folderPath: string;
  audio: LibraryFile;
  transcript: LibraryFile;
  translation?: LibraryFile;
}

export interface LibraryIssue {
  folderPath: string;
  message: string;
  severity: 'info' | 'warning' | 'error';
}

export interface LibraryScanResult {
  sessions: ReaderSession[];
  dictionaries: LibraryFile[];
  dictionary?: LibraryFile;
  issues: LibraryIssue[];
}
