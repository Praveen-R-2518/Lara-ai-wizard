export function voiceAvailable() {
  return Boolean(window.SpeechRecognition || window.webkitSpeechRecognition);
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

export async function captureSpeech({ onStatus = () => {} } = {}) {
  const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!Recognition) throw new Error('This browser does not support voice input. Use your device’s dictation or open the page in regular Chrome.');
  if (window.isSecureContext === false) throw new Error('Open this page over HTTPS or localhost to use the microphone.');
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
