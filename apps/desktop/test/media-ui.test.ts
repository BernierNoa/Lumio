import { IMAGE_MAX_BYTES, PDF_MAX_BYTES, type AgentEvent, type MediaRef } from '@lumio/protocol';
import { describe, expect, it, vi } from 'vitest';
import {
  detectMediaType,
  formatBytes,
  isPdfFile,
  normalizeMediaName,
  validateMediaFile,
} from '../src/renderer/src/chat/media';
import { buildTranscript } from '../src/renderer/src/chat/transcript';
import { ProjectsController } from '../src/renderer/src/projects/projects-controller';
import { createChatStore } from '../src/renderer/src/store';
import type { CoreClient } from '../src/renderer/src/core/client';

describe('pièces jointes images et PDF (utilitaires UI)', () => {
  it('détecte le type depuis le MIME ou l’extension en repli', () => {
    expect(detectMediaType({ type: 'image/png', name: 'x' })).toBe('image/png');
    expect(detectMediaType({ type: 'image/jpg', name: 'x' })).toBe('image/jpeg');
    expect(detectMediaType({ type: '', name: 'capture.WEBP' })).toBe('image/webp');
    expect(detectMediaType({ type: '', name: 'doc.pdf' })).toBe('application/pdf');
    expect(detectMediaType({ type: 'application/pdf', name: 'x' })).toBe('application/pdf');
    expect(detectMediaType({ type: 'text/plain', name: 'notes.txt' })).toBeNull();
    expect(isPdfFile({ type: '', name: 'facture.PDF' })).toBe(true);
  });

  it('nomme proprement une capture collée tout en préservant les vrais noms de fichiers', () => {
    const fixed = new Date(2026, 11, 3, 14, 5, 9);
    expect(normalizeMediaName('image.png', 'image/png', fixed)).toBe('capture-14h05-09.png');
    expect(normalizeMediaName('', 'image/jpeg', fixed)).toBe('capture-14h05-09.jpg');
    expect(normalizeMediaName('maquette-v2.png', 'image/png', fixed)).toBe('maquette-v2.png');
    expect(normalizeMediaName('contrat.pdf', 'application/pdf', fixed)).toBe('contrat.pdf');
  });

  it('valide les limites de taille et les formats avant lecture', () => {
    expect(validateMediaFile({ name: 'ok.png', type: 'image/png', size: 1024 })).toEqual({
      ok: true,
      mediaType: 'image/png',
    });
    expect(validateMediaFile({ name: 'vide.png', type: 'image/png', size: 0 }).ok).toBe(false);
    expect(
      validateMediaFile({ name: 'gros.png', type: 'image/png', size: IMAGE_MAX_BYTES + 1 }).ok,
    ).toBe(false);
    expect(
      validateMediaFile({ name: 'ok.pdf', type: 'application/pdf', size: IMAGE_MAX_BYTES + 100 }),
    ).toEqual({ ok: true, mediaType: 'application/pdf' });
    expect(
      validateMediaFile({ name: 'trop.pdf', type: 'application/pdf', size: PDF_MAX_BYTES + 1 }).ok,
    ).toBe(false);
    expect(validateMediaFile({ name: 'doc.docx', type: '', size: 500 }).ok).toBe(false);
  });

  it('formate les tailles en français', () => {
    expect(formatBytes(512)).toBe('512 o');
    expect(formatBytes(12_800)).toBe('13 Ko');
    expect(formatBytes(2.5 * 1024 * 1024)).toBe('2,5 Mo');
  });

  it('buildTranscript conserve les médias sur les messages utilisateur', () => {
    const ref: MediaRef = {
      id: 'a'.repeat(48),
      kind: 'image',
      name: 'capture.png',
      mediaType: 'image/png',
      size: 1234,
      url: `/media/${'a'.repeat(48)}`,
    };
    const events: AgentEvent[] = [
      { type: 'message.user', sessionId: 's1', seq: 0, ts: 1, text: 'Regarde', media: [ref] },
    ];
    const items = buildTranscript(events);
    expect(items).toEqual([{ kind: 'user', seq: 0, text: 'Regarde', media: [ref] }]);
  });

  it('ProjectsController.addFiles envoie les PDF via chatProject.addPdf et le texte via chatProject.addDoc', async () => {
    const calls: Array<Record<string, unknown>> = [];
    const fakeProject = {
      id: 'p1',
      name: 'P',
      description: '',
      instructions: '',
      starred: false,
      archivedAt: null,
      docCount: 1,
      knowledgeTokens: 10,
      createdAt: 1,
      updatedAt: 2,
    };
    const fakeDoc = {
      id: 'd1',
      chatProjectId: 'p1',
      name: 'doc.pdf',
      chars: 20,
      lines: 1,
      tokens: 5,
      createdAt: 2,
    };
    const client = {
      subscribe: () => () => undefined,
      request: vi.fn(async (cmd: Record<string, unknown>) => {
        calls.push(cmd);
        if (cmd['type'] === 'chatProject.addPdf') {
          return {
            type: 'reply',
            id: '1',
            command: 'chatProject.addPdf',
            data: { project: fakeProject, doc: fakeDoc, pages: 2 },
          };
        }
        return {
          type: 'reply',
          id: '2',
          command: 'chatProject.addDoc',
          data: { project: fakeProject, doc: { ...fakeDoc, id: 'd2', name: 'note.md' } },
        };
      }),
    } as unknown as CoreClient;

    const store = createChatStore();
    const ctrl = new ProjectsController(client, store, () => 'fake');
    const pdfFile = new File([new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d])], 'doc.pdf', {
      type: 'application/pdf',
    });
    const txtFile = new File(['Bonjour'], 'note.md', { type: 'text/markdown' });

    const refused = await ctrl.addFiles('p1', [pdfFile, txtFile]);
    expect(refused).toEqual([]);
    expect(calls.map((c) => c['type'])).toEqual(['chatProject.addPdf', 'chatProject.addDoc']);
    expect(calls[0]).toMatchObject({
      type: 'chatProject.addPdf',
      chatProjectId: 'p1',
      name: 'doc.pdf',
      dataBase64: 'JVBERi0=',
    });
  });
});
