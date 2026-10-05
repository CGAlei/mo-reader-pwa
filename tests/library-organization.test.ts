import { describe, expect, it } from 'vitest';
import { DERIVED_COLLECTION, generatedSessionDirectory, getSessionLibraryLocation, IMPORTED_COLLECTION, INBOX_TOPIC, rootContainsTopicLibraries, unclassifiedImportDirectory } from '../src/domain/library-organization';
import type { ReaderSession } from '../src/domain/models';

function session(folderPath: string, category: string): ReaderSession {
  const name = folderPath.split('/').at(-1) ?? 'Sesión';
  return {
    id: `${folderPath}::${name}`,
    category,
    name,
    folderPath,
    audio: { path: `${folderPath}/${name}.mp3` },
    transcript: { path: `${folderPath}/${name}.json` },
  };
}

describe('library organization', () => {
  it('reconoce el tema y la colección desde la raíz sessions', () => {
    const source = session('sessions/05 - Psicología, hábitos y vida/Importado/Ansiedad', '05 - Psicología, hábitos y vida');
    expect(getSessionLibraryLocation(source)).toEqual({ topic: '05 - Psicología, hábitos y vida', collection: IMPORTED_COLLECTION });
    expect(generatedSessionDirectory('sessions', source, DERIVED_COLLECTION)).toBe('05 - Psicología, hábitos y vida/Sesiones derivadas');
    expect(rootContainsTopicLibraries('sessions', source)).toBe(true);
    expect(unclassifiedImportDirectory('sessions', source)).toBe('00 - Nuevas generaciones/Importado');
  });

  it('conserva el prefijo sessions cuando se selecciona MoReader', () => {
    const source = session('MoReader/sessions/04 - Filosofía y pensamiento/Importado/Conciencia', '04 - Filosofía y pensamiento');
    expect(generatedSessionDirectory('MoReader', source, DERIVED_COLLECTION)).toBe('sessions/04 - Filosofía y pensamiento/Sesiones derivadas');
    expect(generatedSessionDirectory('MoReader', source, IMPORTED_COLLECTION, INBOX_TOPIC)).toBe('sessions/00 - Nuevas generaciones/Importado');
    expect(rootContainsTopicLibraries('MoReader', source)).toBe(true);
    expect(unclassifiedImportDirectory('MoReader', source)).toBe('sessions/00 - Nuevas generaciones/Importado');
  });

  it('escribe directamente en la colección cuando se selecciona un tema', () => {
    const source = session('05 - Psicología, hábitos y vida/Importado/Ansiedad', 'Importado');
    expect(getSessionLibraryLocation(source).topic).toBe('05 - Psicología, hábitos y vida');
    expect(generatedSessionDirectory('05 - Psicología, hábitos y vida', source, DERIVED_COLLECTION)).toBe('Sesiones derivadas');
    expect(rootContainsTopicLibraries('05 - Psicología, hábitos y vida', source)).toBe(false);
    expect(unclassifiedImportDirectory('05 - Psicología, hábitos y vida', source)).toBeNull();
  });
});
