/**
 * Spike 11 — Vérification des prérequis Voix 100 % local (Piper TTS + whisper.cpp STT).
 * Exécution : `pnpm --filter @lumio/core exec tsx ../../spikes/11-voice-local.ts`
 */
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

async function probe(cmd: string, args: string[]): Promise<{ found: boolean; detail: string }> {
  try {
    const { stdout, stderr } = await execFileAsync(cmd, args, { timeout: 5000 });
    return { found: true, detail: (stdout || stderr).trim().split('\n')[0] ?? 'ok' };
  } catch (e) {
    return { found: false, detail: e instanceof Error ? e.message : String(e) };
  }
}

/** Construit un WAV PCM 16 kHz mono 16 bits silencieux pour vérifier la structure RIFF. */
function silentWav(durationMs = 200): Buffer {
  const sampleRate = 16_000;
  const numSamples = Math.floor((sampleRate * durationMs) / 1000);
  const dataBytes = numSamples * 2;
  const buf = Buffer.alloc(44 + dataBytes);
  buf.write('RIFF', 0);
  buf.writeUInt32LE(36 + dataBytes, 4);
  buf.write('WAVE', 8);
  buf.write('fmt ', 12);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20); // PCM
  buf.writeUInt16LE(1, 22); // mono
  buf.writeUInt32LE(sampleRate, 24);
  buf.writeUInt32LE(sampleRate * 2, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write('data', 36);
  buf.writeUInt32LE(dataBytes, 40);
  return buf;
}

async function main() {
  const piper = await probe(process.platform === 'win32' ? 'piper.exe' : 'piper', ['--version']);
  const whisper = await probe(process.platform === 'win32' ? 'whisper-cli.exe' : 'whisper-cli', [
    '--help',
  ]);
  const wav = silentWav(250);
  console.log(
    JSON.stringify(
      {
        platform: process.platform,
        arch: process.arch,
        piper,
        whisper,
        sampleWavBytes: wav.length,
        sampleWavRiff: wav.subarray(0, 4).toString('ascii'),
      },
      null,
      2,
    ),
  );
}

void main();
