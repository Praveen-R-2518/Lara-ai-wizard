export function voiceAvailable() {
  return Boolean(window.SpeechRecognition || window.webkitSpeechRecognition || canRecord());
}

function canRecord() {
  return Boolean(window.navigator?.mediaDevices?.getUserMedia && window.MediaRecorder &&
    window.AudioContext && window.OfflineAudioContext);
}

const voiceErrors = {
  'not-allowed': 'Microphone access was blocked. Allow microphone access for this site and try again.',
  'audio-capture': 'No microphone was available. Check your microphone connection and input settings.',
  'no-speech': 'No speech was heard. Try again and speak after Listening appears.',
  'network': 'The browser’s speech service could not connect. Open this page in regular Chrome or use your device’s dictation.',
  'service-not-allowed': 'This browser could not use its speech service. Open this page in regular Chrome or use your device’s dictation.',
  'language-not-supported': 'The browser’s speech service does not support this page’s language.',
  aborted: 'Voice input stopped. Try the microphone again.'
};

function voiceError(code) {
  const error = new Error(voiceErrors[code] ?? 'Could not start voice input. Try the microphone again or use your device’s dictation.');
  error.code = code;
  return error;
}

async function prepareLocalSpeech(Recognition, lang, onStatus) {
  if (!Recognition.available) return false;
  const options = { langs: [lang], processLocally: true };
  try {
    const status = await Recognition.available(options);
    if (status === 'available') return true;
    if (!['downloadable', 'downloading'].includes(status) || !Recognition.install) return false;
    onStatus('Preparing on-device speech…');
    return await Recognition.install(options);
  } catch {
    return false;
  }
}

export async function captureSpeech({ onStatus = () => {}, onTranscript = () => {}, stopSignal } = {}) {
  const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (window.isSecureContext === false) throw new Error('Open this page over HTTPS or localhost to use the microphone.');
  if (canRecord()) {
    const { local, streaming } = await localTranscription();
    if (streaming && window.AudioWorkletNode) return transcribeLive(onStatus, onTranscript, stopSignal);
    if (local) return transcribeRecording(onStatus, stopSignal);
  }
  if (!Recognition) throw new Error('This browser does not support voice input. Use your device’s dictation or open the page in regular Chrome.');
  const pageLanguage = document.documentElement.lang;
  const lang = !pageLanguage || pageLanguage.toLowerCase() === 'en' ? 'en-US' : pageLanguage;
  const local = Recognition.available ? await prepareLocalSpeech(Recognition, lang, onStatus) : false;
  try {
    return await recognize(Recognition, lang, local, onStatus);
  } catch (error) {
    if (!local || !['language-not-supported', 'service-not-allowed', 'network'].includes(error.code)) throw error;
    return recognize(Recognition, lang, false, onStatus);
  }
}

async function localTranscription() {
  try {
    const response = await fetch('/api/voice/status', { signal: AbortSignal.timeout(3000) });
    return response.ok ? await response.json() : {};
  } catch {
    return {};
  }
}

async function microphone() {
  try {
    return await window.navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1 } });
  } catch (error) {
    throw voiceError(error.name === 'NotAllowedError' || error.name === 'SecurityError' ? 'not-allowed' : 'audio-capture');
  }
}

async function voiceRequest(path, audio) {
  const response = await fetch(path, {
    method: 'POST', signal: AbortSignal.timeout(8000),
    ...(audio ? { headers: { 'Content-Type': 'application/octet-stream' }, body: audio } : {})
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error ?? 'Live transcription could not complete.');
  return result;
}

async function transcribeLive(onStatus, onTranscript, stopSignal) {
  const stream = await microphone();
  let context;
  let path;
  let complete = false;
  try {
    context = new window.AudioContext({ sampleRate: 16000 });
    if (context.sampleRate !== 16000 || !context.audioWorklet) {
      return await transcribeStreamRecording(stream, onStatus, stopSignal);
    }
    await context.audioWorklet.addModule(new URL('./live-audio.js', import.meta.url));
    await context.resume();
    const { id } = await voiceRequest('/api/voice/live');
    path = '/api/voice/live/' + encodeURIComponent(id);
    const processor = new window.AudioWorkletNode(context, 'lara-live-audio');
    const input = context.createMediaStreamSource(stream);
    const result = await new Promise((resolve, reject) => {
      let queue = Promise.resolve();
      let stopped = false;
      let speech = false;
      let quiet = 0;
      function stop() {
        if (stopped) return;
        stopped = true;
        onStatus('Finishing transcript…');
        processor.port.postMessage('finish');
      }
      const timer = setTimeout(stop, 30_000);
      const finish = async () => {
        clearTimeout(timer);
        stopSignal?.removeEventListener('abort', stop);
        for (const track of stream.getTracks()) track.stop();
        await queue;
        return voiceRequest(path + '/finish');
      };
      processor.port.onmessage = ({ data }) => {
        if (data.done) { finish().then(resolve, reject); return; }
        queue = queue.then(async () => {
          const { text } = await voiceRequest(path, data.audio);
          if (text) speech = true;
          onTranscript(text);
        }).catch(error => {
          clearTimeout(timer);
          stopSignal?.removeEventListener('abort', stop);
          reject(error);
        });
        speech ||= data.voiced;
        quiet = data.voiced ? 0 : quiet + data.frames;
        if (speech && quiet >= 24000) stop();
      };
      stopSignal?.addEventListener('abort', stop, { once: true });
      onStatus('Listening live…', true);
      input.connect(processor).connect(context.destination);
      if (stopSignal?.aborted) stop();
    });
    complete = true;
    if (!result.text) throw voiceError('no-speech');
    return result.text;
  } finally {
    for (const track of stream.getTracks()) track.stop();
    if (context) await context.close();
    if (path && !complete) voiceRequest(path + '/finish').catch(() => {});
  }
}

async function transcribeRecording(onStatus, stopSignal) {
  return transcribeStreamRecording(await microphone(), onStatus, stopSignal);
}

async function transcribeStreamRecording(stream, onStatus, stopSignal) {
  let blob;
  try {
    blob = await recordAudio(stream, onStatus, stopSignal);
  } finally {
    for (const track of stream.getTracks()) track.stop();
  }

  onStatus('Transcribing locally…');
  const audio = await toPcm(blob);
  const response = await fetch('/api/voice/transcribe', {
    method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: audio,
    signal: AbortSignal.timeout(25_000)
  }).catch(() => { throw new Error('Could not reach local transcription. Try the microphone again.'); });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error ?? 'Local transcription could not complete.');
  return result.text;
}

function recordAudio(stream, onStatus, stopSignal) {
  return new Promise((resolve, reject) => {
    const recorder = new window.MediaRecorder(stream);
    const chunks = [];
    const stop = () => { if (recorder.state !== 'inactive') recorder.stop(); };
    const timer = setTimeout(stop, 8_000);
    const cleanup = () => {
      clearTimeout(timer);
      stopSignal?.removeEventListener('abort', stop);
    };
    recorder.ondataavailable = event => { if (event.data.size) chunks.push(event.data); };
    recorder.onerror = () => { cleanup(); reject(new Error('Could not record microphone audio.')); };
    recorder.onstop = () => {
      cleanup();
      if (chunks.length) resolve(new Blob(chunks, { type: recorder.mimeType }));
      else reject(voiceError('no-speech'));
    };
    try { recorder.start(); }
    catch (error) { cleanup(); reject(error); return; }
    stopSignal?.addEventListener('abort', stop, { once: true });
    if (stopSignal?.aborted) stop();
    onStatus('Recording… Click the microphone again to stop.', true);
  });
}

async function toPcm(blob) {
  const context = new window.AudioContext();
  let decoded;
  try {
    decoded = await context.decodeAudioData(await blob.arrayBuffer());
  } finally {
    await context.close();
  }
  const rate = 16000;
  const offline = new window.OfflineAudioContext(1, Math.max(1, Math.ceil(decoded.duration * rate)), rate);
  const source = offline.createBufferSource();
  source.buffer = decoded;
  source.connect(offline.destination);
  source.start();
  const samples = (await offline.startRendering()).getChannelData(0);
  const pcm = new DataView(new ArrayBuffer(samples.length * 2));
  for (let i = 0; i < samples.length; i += 1) {
    pcm.setInt16(i * 2, Math.round(Math.max(-1, Math.min(1, samples[i])) * 32767), true);
  }
  return pcm.buffer;
}

function recognize(Recognition, lang, local, onStatus) {
  return new Promise((resolve, reject) => {
    const recognition = new Recognition();
    recognition.lang = lang;
    recognition.continuous = false;
    recognition.interimResults = false;
    if (local) recognition.processLocally = true;

    function finish(error, transcript) {
      clearTimeout(timer);
      recognition.onstart = recognition.onresult = recognition.onerror = recognition.onend = null;
      if (error) reject(error);
      else resolve(transcript);
    }

    const timer = setTimeout(() => {
      finish(voiceError('no-speech'));
      recognition.abort();
    }, 20_000);
    onStatus('Starting microphone…');
    recognition.onstart = () => onStatus('Listening…');
    recognition.onresult = event => {
      const transcript = event.results[event.resultIndex ?? 0]?.[0]?.transcript?.trim();
      if (transcript) finish(null, transcript);
    };
    recognition.onerror = event => finish(voiceError(event.error));
    recognition.onend = () => finish(voiceError('no-speech'));
    try { recognition.start(); }
    catch (error) { finish(voiceError(error.name === 'NotAllowedError' || error.name === 'SecurityError' ? 'not-allowed' : 'start-failed')); }
  });
}

export function speak(text) {
  if (!window.speechSynthesis) return;
  window.speechSynthesis.cancel();
  window.speechSynthesis.speak(new SpeechSynthesisUtterance(text));
}
