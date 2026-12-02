import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';

const model = process.env.LARA_VOSK_MODEL;
const python = process.env.LARA_VOICE_PYTHON || 'python';
const script = fileURLToPath(new URL('./transcribe.py', import.meta.url));
const byteLimit = 16000 * 2 * 12;
let active = false;
const live = new Map();

function failure(status, message) {
  return Object.assign(new Error(message), { status });
}

export function localVoiceEnabled() {
  return Boolean(model && existsSync(model));
}

export function openLiveVoice(wake = false) {
  if (!localVoiceEnabled()) throw failure(503, 'Local transcription is unavailable.');
  if (live.size >= 4) throw failure(429, 'Live voice is busy. Try again in a moment.');
  const id = randomUUID();
  const args = [script, model, '--stream'];
  if (wake) args.push('--wake');
  const child = spawn(python, args, {
    stdio: ['pipe', 'pipe', 'ignore'], timeout: 40_000, windowsHide: true
  });
  const output = createInterface({ input: child.stdout });
  const session = { child, lines: output[Symbol.asyncIterator](), busy: false };
  live.set(id, session);
  const cleanup = () => { live.delete(id); output.close(); };
  child.once('error', cleanup);
  child.once('close', cleanup);
  child.stdin.on('error', () => { child.kill(); });
  return { id };
}

export async function streamLiveVoice(request, id, finish) {
  const session = live.get(id);
  if (!session) throw failure(404, 'This listening session has ended.');
  if (session.busy) throw failure(409, 'Wait for the current voice update.');
  session.busy = true;
  try {
    if (finish) session.child.stdin.end();
    else {
      const audio = await readAudio(request, 16000 * 2);
      session.child.stdin.write(audio.toString('base64') + '\n');
    }
    const line = await session.lines.next();
    if (line.done) throw failure(503, 'Live transcription stopped. Try the microphone again.');
    return JSON.parse(line.value);
  } catch (error) {
    session.child.kill();
    throw error;
  } finally {
    session.busy = false;
  }
}

async function readAudio(request, limit) {
  if (request.headers['content-type'] !== 'application/octet-stream') throw failure(415, 'Send 16 kHz mono PCM audio.');
  const chunks = [];
  let length = 0;
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    length += chunk.length;
    if (length > limit) {
      request.resume();
      throw failure(413, 'This audio segment is too long.');
    }
    chunks.push(chunk);
  }
  if (!length || length % 2) throw failure(400, 'The segment did not contain valid audio.');
  return Buffer.concat(chunks);
}

function recognize(audio) {
  return new Promise((resolve, reject) => {
    const child = spawn(python, [script, model], { stdio: ['pipe', 'pipe', 'ignore'], timeout: 20_000, windowsHide: true });
    let output = '';
    child.stdout.setEncoding('utf8').on('data', chunk => { output += chunk; });
    child.stdin.on('error', reject);
    child.on('error', reject);
    child.on('close', code => {
      try {
        if (code !== 0) throw new Error('Transcriber failed');
        resolve(JSON.parse(output).text);
      } catch (error) {
        reject(error);
      }
    });
    child.stdin.end(audio);
  });
}

export async function transcribe(request) {
  if (!localVoiceEnabled()) throw failure(503, 'Local transcription is unavailable.');
  if (active) throw failure(429, 'Another message is being transcribed. Try the microphone again.');
  active = true;
  try {
    const audio = await readAudio(request, byteLimit);
    let text;
    try { text = await recognize(audio); }
    catch { throw failure(503, 'Local transcription could not start. Try again or use Windows voice typing.'); }
    if (!text?.trim()) throw failure(422, 'No words were recognized. Speak clearly and try again.');
    return { text: text.trim() };
  } finally {
    active = false;
  }
}
