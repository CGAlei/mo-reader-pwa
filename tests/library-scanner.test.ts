import { describe, expect, it } from 'vitest';
import { scanLibraryFiles } from '../src/domain/library-scanner';
import type { LibraryFile } from '../src/domain/models';

function fake(path: string): LibraryFile {
  return { path, file: new File([''], path.split('/').at(-1) ?? path) };
}

describe('scanLibraryFiles', () => {
  it('empareja sesiones por nombre y deriva la categoría', () => {
    const result = scanLibraryFiles([
      fake('MoReader/sessions/Philosophy/Tema/Tema.m4a'),
      fake('MoReader/sessions/Philosophy/Tema/Tema.json'),
      fake('MoReader/sessions/Philosophy/Tema/Tema.es.json'),
      fake('MoReader/dictionary/maindata.json'),
    ]);

    expect(result.sessions).toHaveLength(1);
    expect(result.sessions[0].category).toBe('Philosophy');
    expect(result.sessions[0].translation?.path).toContain('.es.json');
    expect(result.dictionary?.path).toContain('maindata.json');
    expect(result.dictionaries).toHaveLength(1);
  });

  it('devuelve todos los léxicos en orden de base a sobrescritura', () => {
    const result = scanLibraryFiles([
      fake('MoReader/dictionary/lexicon-local.v1.jsonl'),
      fake('MoReader/dictionary/maindata.json'),
      fake('MoReader/dictionary/lexicon-core.v1.jsonl'),
    ]);

    expect(result.dictionaries.map((item) => item.path)).toEqual([
      'MoReader/dictionary/maindata.json',
      'MoReader/dictionary/lexicon-core.v1.jsonl',
      'MoReader/dictionary/lexicon-local.v1.jsonl',
    ]);
    expect(result.dictionary?.path).toContain('lexicon-local.v1.jsonl');
  });

  it('reporta parejas incompletas sin crear sesiones inválidas', () => {
    const result = scanLibraryFiles([
      fake('MoReader/sessions/History/Incompleta/Incompleta.mp3'),
    ]);

    expect(result.sessions).toHaveLength(0);
    expect(result.issues.some((issue) => issue.message.includes('Falta el JSON'))).toBe(true);
  });

  it('indexa referencias diferidas sin abrir el MP3 ni el JSON', () => {
    let opened = 0;
    const lazy = (path: string): LibraryFile => ({
      path,
      handle: { async getFile() { opened += 1; return new File([''], path.split('/').at(-1) ?? path); } },
    });
    const result = scanLibraryFiles([
      lazy('Tecnología/Sesión/Sesión.mp3'),
      lazy('Tecnología/Sesión/Sesión.json'),
    ]);
    expect(result.sessions).toHaveLength(1);
    expect(result.sessions[0].category).toBe('Tecnología');
    expect(result.sessions[0].audio.handle).toBeDefined();
    expect(result.sessions[0].transcript.handle).toBeDefined();
    expect(opened).toBe(0);
  });

  it('indexa la raíz completa con bibliotecas temáticas y colecciones internas', () => {
    let opened = 0;
    const lazy = (path: string): LibraryFile => ({
      path,
      handle: { async getFile() { opened += 1; return new File([''], path.split('/').at(-1) ?? path); } },
    });
    const result = scanLibraryFiles([
      lazy('sessions/04 - Filosofía y pensamiento/Importado/Conciencia/Conciencia.mp3'),
      lazy('sessions/04 - Filosofía y pensamiento/Importado/Conciencia/Conciencia.json'),
      lazy('sessions/04 - Filosofía y pensamiento/Sesiones derivadas/Conciencia · D01/Conciencia · D01.mp3'),
      lazy('sessions/04 - Filosofía y pensamiento/Sesiones derivadas/Conciencia · D01/Conciencia · D01.json'),
      lazy('sessions/05 - Psicología, hábitos y vida/Importado/Ansiedad/Ansiedad.m4a'),
      lazy('sessions/05 - Psicología, hábitos y vida/Importado/Ansiedad/Ansiedad.json'),
    ]);

    expect(result.sessions).toHaveLength(3);
    expect(result.sessions.map((session) => session.category)).toEqual([
      '04 - Filosofía y pensamiento',
      '04 - Filosofía y pensamiento',
      '05 - Psicología, hábitos y vida',
    ]);
    expect(opened).toBe(0);
  });
});
