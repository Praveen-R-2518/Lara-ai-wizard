import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const model = process.env.LARA_VOSK_MODEL;
const python = process.env.LARA_VOICE_PYTHON || 'python';
const script = fileURLToPath(new URL('./transcribe.py', import.meta.url));
const byteLimit = 16000 * 2 * 12;
let active = false;

function failure(status, message) {
  return Object.assign(new Error(message), { status });
}

export function localVoiceEnabled() {
  return Boolean(model && existsSync(model));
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
  if (request.headers['content-type'] !== 'application/octet-stream') throw failure(415, 'Send 16 kHz mono PCM audio.');
  if (active) throw failure(429, 'Another message is being transcribed. Try the microphone again.');
  active = true;
  try {
    const chunks = [];
    let length = 0;
    for await (const chunk of request.iterator({ destroyOnReturn: false })) {
      length += chunk.length;
      if (length > byteLimit) {
        request.resume();
        throw failure(413, 'This recording is too long. Try a shorter message.');
      }
      chunks.push(chunk);
    }
    if (!length || length % 2) throw failure(400, 'The recording did not contain valid audio.');
    let text;
    try { text = await recognize(Buffer.concat(chunks)); }
    catch { throw failure(503, 'Local transcription could not start. Try again or use Windows voice typing.'); }
    if (!text?.trim()) throw failure(422, 'No words were recognized. Speak clearly and try again.');
    return { text: text.trim() };
  } finally {
    active = false;
  }
}
