import type { Options, Query, SDKUserMessage } from '@anthropic-ai/claude-agent-sdk';
import {
  ProtocolError,
  decodeServerMessage,
  encodeClientMessage,
  type ServerMessage,
} from '@lumio/protocol';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import { CLAUDE_CAPABILITIES, type AdapterMedia } from '../src/adapter';
import { ClaudeAdapter } from '../src/adapters/claude';
import { FakeAdapter } from '../src/adapters/fake';
import { MediaStore, verifyMediaSignature } from '../src/media';
import { extractPdf, isPdfBuffer } from '../src/pdf';
import { startCore } from '../src/server';
import { fixture } from './helpers';

/** PNG 1×1 pixel valide (header PNG + IHDR + IDAT + IEND). */
const PNG_1X1 = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
  'base64',
);

/** Fabrique un PDF minimal 100 % conforme avec 1 ou N pages de texte (parsé par `unpdf`). */
function buildSamplePdf(pages: readonly string[]): Buffer {
  const objects: string[] = [];
  // 1: Catalog, 2: Pages, 3: Font Helvetica, ensuite pour chaque page : Page + Content stream
  const pageIds: number[] = [];
  const baseObj = 4;
  for (let i = 0; i < pages.length; i++) pageIds.push(baseObj + i * 2);

  objects.push('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n');
  objects.push(
    `2 0 obj\n<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pages.length} >>\nendobj\n`,
  );
  objects.push(
    '3 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n',
  );

  for (let i = 0; i < pages.length; i++) {
    const pageId = baseObj + i * 2;
    const contentId = pageId + 1;
    const escaped = pages[i]!.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
    const stream = escaped ? `BT /F1 12 Tf 72 720 Td (${escaped}) Tj ET\n` : '';
    objects.push(
      `${pageId} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents ${contentId} 0 R >>\nendobj\n`,
    );
    objects.push(
      `${contentId} 0 obj\n<< /Length ${Buffer.byteLength(stream, 'latin1')} >>\nstream\n${stream}endstream\nendobj\n`,
    );
  }

  let body = '%PDF-1.4\n';
  const offsets: number[] = [0];
  for (const obj of objects) {
    offsets.push(Buffer.byteLength(body, 'latin1'));
    body += obj;
  }
  const xrefOffset = Buffer.byteLength(body, 'latin1');
  body += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i <= objects.length; i++) {
    body += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  body += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  return Buffer.from(body, 'latin1');
}

const tempDirs: string[] = [];
afterEach(() => {
  while (tempDirs.length) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe('extraction PDF', () => {
  it('extrait le texte d’un PDF simple et multi-pages', async () => {
    const single = await extractPdf(buildSamplePdf(['Bonjour Lumio PDF']));
    expect(single.pages).toBe(1);
    expect(single.text).toContain('Bonjour Lumio PDF');

    const multi = await extractPdf(buildSamplePdf(['Chapitre Un', 'Chapitre Deux']));
    expect(multi.pages).toBe(2);
    expect(multi.text).toContain('--- Page 1 ---');
    expect(multi.text).toContain('Chapitre Un');
    expect(multi.text).toContain('--- Page 2 ---');
    expect(multi.text).toContain('Chapitre Deux');
  });

  it('renvoie un texte vide pour un PDF sans texte et rejette un non-PDF', async () => {
    const blank = await extractPdf(buildSamplePdf(['']));
    expect(blank.pages).toBe(1);
    expect(blank.text).toBe('');

    expect(isPdfBuffer(Buffer.from('pas un pdf'))).toBe(false);
    await expect(extractPdf(Buffer.from('pas un pdf'))).rejects.toThrow(ProtocolError);
  });
});

describe('MediaStore et signatures', () => {
  it('vérifie les signatures binaires et refuse les formats usurpés', () => {
    expect(verifyMediaSignature(PNG_1X1, 'image/png')).toBe(true);
    expect(verifyMediaSignature(PNG_1X1, 'image/jpeg')).toBe(false);
    expect(verifyMediaSignature(Buffer.from([0xff, 0xd8, 0xff, 0xe0]), 'image/jpeg')).toBe(true);
    expect(verifyMediaSignature(Buffer.from('GIF89a...'), 'image/gif')).toBe(true);
    expect(verifyMediaSignature(Buffer.from('RIFF\x00\x00\x00\x00WEBP'), 'image/webp')).toBe(true);
    expect(verifyMediaSignature(buildSamplePdf(['ok']), 'application/pdf')).toBe(true);
  });

  it('persiste les images et PDF sur disque hors SQLite et résout par ID', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'lumio-media-'));
    tempDirs.push(dir);
    const store = new MediaStore(dir);

    const imgRef = await store.put({
      name: 'capture.png',
      mediaType: 'image/png',
      dataBase64: PNG_1X1.toString('base64'),
    });
    expect(imgRef.kind).toBe('image');
    expect(imgRef.url).toBe(`/media/${imgRef.id}`);
    expect(imgRef.size).toBe(PNG_1X1.length);

    const loaded = store.get(imgRef.id);
    expect(loaded?.data.equals(PNG_1X1)).toBe(true);
    expect(loaded?.filePath && existsSync(loaded.filePath)).toBe(true);

    const pdfBuf = buildSamplePdf(['Contrat de test']);
    const pdfRef = await store.put({
      name: 'contrat.pdf',
      mediaType: 'application/pdf',
      dataBase64: pdfBuf.toString('base64'),
    });
    expect(pdfRef.kind).toBe('pdf');
    expect(pdfRef.pages).toBe(1);
    expect(store.get(pdfRef.id)?.extractedText).toContain('Contrat de test');

    await expect(
      store.put({
        name: 'faux.jpg',
        mediaType: 'image/jpeg',
        dataBase64: PNG_1X1.toString('base64'),
      }),
    ).rejects.toThrowError(expect.objectContaining({ code: 'invalid_attachment' }));

    expect(() => store.resolveIds(['0'.repeat(48)])).toThrowError(
      expect.objectContaining({ code: 'invalid_attachment' }),
    );
  });
});

describe('ClaudeAdapter multimodal', () => {
  it('envoie des blocs image et document (PDF) natifs au SDK', async () => {
    const received: SDKUserMessage[] = [];
    const adapter = new ClaudeAdapter({
      queryFn: ({ prompt }: { prompt: AsyncIterable<SDKUserMessage>; options?: Options }) => {
        const iter: AsyncIterable<unknown> = {
          [Symbol.asyncIterator]() {
            let done = false;
            return {
              async next() {
                if (done) return { value: undefined, done: true };
                done = true;
                for await (const msg of prompt) {
                  received.push(msg);
                  break;
                }
                return { value: undefined, done: true };
              },
            };
          },
        };
        return Object.assign(iter, {
          interrupt: async () => undefined,
          setPermissionMode: async () => undefined,
          setModel: async () => undefined,
          applyFlagSettings: async () => undefined,
          close: () => undefined,
        }) as unknown as Query;
      },
    });
    const session = adapter.start(
      { cwd: tmpdir(), permissionMode: 'default' },
      {
        emit: () => undefined,
        setEngineSessionId: () => undefined,
        crash: () => undefined,
      },
    );
    const pdfBuf = buildSamplePdf(['Doc']);
    const media: AdapterMedia[] = [
      {
        id: 'a'.repeat(48),
        kind: 'image',
        name: 'screen.png',
        mediaType: 'image/png',
        data: PNG_1X1,
      },
      {
        id: 'b'.repeat(48),
        kind: 'pdf',
        name: 'spec.pdf',
        mediaType: 'application/pdf',
        data: pdfBuf,
      },
    ];
    session.send('Regarde ça', media);
    await new Promise((r) => setTimeout(r, 30));
    await session.close();

    expect(received).toHaveLength(1);
    const content = received[0]!.message.content as unknown as Array<Record<string, unknown>>;
    expect(Array.isArray(content)).toBe(true);
    expect(content).toHaveLength(3);
    expect(content[0]).toMatchObject({
      type: 'image',
      source: { type: 'base64', media_type: 'image/png', data: PNG_1X1.toString('base64') },
    });
    expect(content[1]).toMatchObject({
      type: 'document',
      title: 'spec.pdf',
      source: {
        type: 'base64',
        media_type: 'application/pdf',
        data: pdfBuf.toString('base64'),
      },
    });
    expect(content[2]).toEqual({ type: 'text', text: 'Regarde ça' });
  });
});

describe('serveur WS + HTTP : media.upload, session.send(media), chatProject.addPdf', () => {
  it('dépose image + PDF, les sert sur /media/<id>, les joint au message et importe un PDF en projet', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'lumio-core-media-'));
    tempDirs.push(dir);
    const sentMedia: Array<readonly AdapterMedia[] | undefined> = [];
    const inner = new FakeAdapter({ fixture: fixture('fake-chat.jsonl') });
    const core = await startCore({
      token: 'secret-media-token-1234',
      dataDir: dir,
      disableAgentScheduler: true,
      adapters: {
        fake: {
          engine: 'fake',
          capabilities: CLAUDE_CAPABILITIES,
          start: (o, sink) => {
            const s = inner.start(o, sink);
            const origSend = s.send.bind(s);
            s.send = (t, m) => {
              sentMedia.push(m);
              origSend(t, m);
            };
            return s;
          },
        },
      },
    });

    const ws = new WebSocket(`${core.url}/?token=secret-media-token-1234`);
    const queue: ServerMessage[] = [];
    const waiters = new Map<string, (m: ServerMessage) => void>();
    ws.on('message', (raw) => {
      const m = decodeServerMessage(raw.toString());
      if ((m.type === 'reply' || m.type === 'error') && m.id && waiters.has(m.id)) {
        const w = waiters.get(m.id)!;
        waiters.delete(m.id);
        w(m);
      } else {
        queue.push(m);
      }
    });
    await new Promise<void>((resolve) => ws.once('open', resolve));

    let reqSeq = 0;
    const req = (cmd: Record<string, unknown>) =>
      new Promise<ServerMessage>((resolve) => {
        const id = `r-${++reqSeq}`;
        waiters.set(id, resolve);
        ws.send(encodeClientMessage({ id, ...cmd } as never));
      });

    try {
      // 1. Upload d'une image
      const upImg = await req({
        type: 'media.upload',
        name: 'capture.png',
        mediaType: 'image/png',
        dataBase64: PNG_1X1.toString('base64'),
      });
      expect(upImg.type).toBe('reply');
      const imgRef = (upImg as Extract<ServerMessage, { type: 'reply'; command: 'media.upload' }>)
        .data.media;
      expect(imgRef.kind).toBe('image');

      // Vérifie GET /media/<id>
      const httpBase = core.url.replace(/^ws/, 'http');
      const resImg = await fetch(`${httpBase}${imgRef.url}`);
      expect(resImg.status).toBe(200);
      expect(resImg.headers.get('content-type')).toBe('image/png');
      expect(resImg.headers.get('x-content-type-options')).toBe('nosniff');
      expect(Buffer.from(await resImg.arrayBuffer()).equals(PNG_1X1)).toBe(true);

      // 2. Upload d'un PDF et envoi sans texte dans une session
      const pdfBuf = buildSamplePdf(['Rapport annuel 2026']);
      const upPdf = await req({
        type: 'media.upload',
        name: 'rapport.pdf',
        mediaType: 'application/pdf',
        dataBase64: pdfBuf.toString('base64'),
      });
      const pdfRef = (upPdf as Extract<ServerMessage, { type: 'reply'; command: 'media.upload' }>)
        .data.media;
      expect(pdfRef.kind).toBe('pdf');
      expect(pdfRef.pages).toBe(1);

      const resPdf = await fetch(`${httpBase}${pdfRef.url}`);
      expect(resPdf.status).toBe(200);
      expect(resPdf.headers.get('content-disposition')).toBe('attachment');

      const created = await req({
        type: 'session.create',
        kind: 'chat',
        engine: 'fake',
        permissionMode: 'default',
      });
      const sessionId = (
        created as Extract<ServerMessage, { type: 'reply'; command: 'session.create' }>
      ).data.session.id;

      const sentReply = await req({
        type: 'session.send',
        sessionId,
        text: '',
        media: [imgRef.id, pdfRef.id],
      });
      expect(sentReply.type).toBe('reply');
      expect(sentMedia).toHaveLength(1);
      expect(sentMedia[0]?.map((m) => m.name)).toEqual(['capture.png', 'rapport.pdf']);

      const hist = await req({ type: 'session.get', sessionId });
      const events = (hist as Extract<ServerMessage, { type: 'reply'; command: 'session.get' }>)
        .data.events;
      const userEv = events.find((e) => e.type === 'message.user');
      expect(userEv && userEv.type === 'message.user' ? userEv.media : undefined).toEqual([
        imgRef,
        pdfRef,
      ]);

      // 3. Import PDF dans un Projet du Chat
      const projReply = await req({
        type: 'chatProject.create',
        name: 'Juridique',
        description: '',
      });
      const chatProjectId = (
        projReply as Extract<ServerMessage, { type: 'reply'; command: 'chatProject.create' }>
      ).data.project.id;

      const addPdf = await req({
        type: 'chatProject.addPdf',
        chatProjectId,
        name: 'rapport.pdf',
        dataBase64: pdfBuf.toString('base64'),
      });
      expect(addPdf.type).toBe('reply');
      const addPdfData = (
        addPdf as Extract<ServerMessage, { type: 'reply'; command: 'chatProject.addPdf' }>
      ).data;
      expect(addPdfData.pages).toBe(1);
      expect(addPdfData.doc.name).toBe('rapport.pdf');

      const docReply = await req({ type: 'chatProject.getDoc', docId: addPdfData.doc.id });
      const docContent = (
        docReply as Extract<ServerMessage, { type: 'reply'; command: 'chatProject.getDoc' }>
      ).data.content;
      expect(docContent).toContain('Rapport annuel 2026');

      // PDF vide / scanné refusé proprement dans la base de connaissances texte
      const blankPdf = buildSamplePdf(['']);
      const badPdf = await req({
        type: 'chatProject.addPdf',
        chatProjectId,
        name: 'scan.pdf',
        dataBase64: blankPdf.toString('base64'),
      });
      expect(badPdf.type).toBe('error');
      expect((badPdf as Extract<ServerMessage, { type: 'error' }>).error.code).toBe(
        'invalid_attachment',
      );
    } finally {
      ws.close();
      await core.close();
    }
  });
});
