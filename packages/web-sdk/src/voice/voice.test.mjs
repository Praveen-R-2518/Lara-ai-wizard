import assert from 'node:assert/strict';
import { test } from 'node:test';
import { captureSpeech, createWakeListener } from './voice.js';
import { setTimeout as delay } from 'node:timers/promises';

function browser(t, { events, availability }) {
  const sessions = [];
  let installs = 0;
  class Recognition {
    abort() {}
    start() {
      sessions.push({ lang: this.lang, local: Boolean(this.processLocally) });
      const event = events.shift();
      queueMicrotask(() => {
        this.onstart?.();
        if (!event) return;
        if (event.code) this.onerror?.({ error: event.code });
        else this.onresult?.({ resultIndex: 0, results: [[{ transcript: event.text }]] });
        this.onend?.();
      });
    }
  }
  if (availability) {
    Recognition.available = async () => availability;
    Recognition.install = async () => { installs += 1; return true; };
  }
  const oldWindow = globalThis.window;
  const oldDocument = globalThis.document;
  globalThis.window = Object.assign(new EventTarget(), { webkitSpeechRecognition: Recognition, isSecureContext: true });
  globalThis.document = Object.assign(new EventTarget(), { documentElement: { lang: 'en' } });
  t.after(() => { globalThis.window = oldWindow; globalThis.document = oldDocument; });
  return { sessions, installs: () => installs };
}

test('uses the browser speech service and keeps the transcript editable', async t => {
  const { sessions } = browser(t, { events: [{ text: ' Track my order ' }] });
  const statuses = [];
  assert.equal(await captureSpeech({ onStatus: message => statuses.push(message) }), 'Track my order');
  assert.deepEqual(sessions, [{ lang: 'en-US', local: false }]);
  assert.deepEqual(statuses, ['Starting microphone…', 'Listening…']);
});

test('installs a supported language pack and starts on-device speech', async t => {
  const { sessions, installs } = browser(t, { availability: 'downloadable', events: [{ text: 'Create a new customer' }] });
  assert.equal(await captureSpeech(), 'Create a new customer');
  assert.equal(installs(), 1);
  assert.deepEqual(sessions, [{ lang: 'en-US', local: true }]);
});

test('falls back if on-device recognition cannot use its service', async t => {
  const { sessions } = browser(t, { availability: 'available', events: [{ code: 'service-not-allowed' }, { text: 'Hello' }] });
  assert.equal(await captureSpeech(), 'Hello');
  assert.deepEqual(sessions.map(session => session.local), [true, false]);
});

test('reports microphone permission and network errors separately', async t => {
  const { sessions } = browser(t, { events: [{ code: 'not-allowed' }, { code: 'network' }] });
  await assert.rejects(captureSpeech(), /Allow microphone access/);
  assert.equal(sessions.length, 1);
  await assert.rejects(captureSpeech(), /Open this page in regular Chrome/);
});

test('ignores unrelated speech, opens on the wake phrase, and listens again after closing', async t => {
  const { sessions } = browser(t, { events: [{ text: 'LARA' }, { text: 'Hey, LARA!' }, { text: 'Hey Laura' }] });
  let opened = 0;
  const wake = createWakeListener({ onWake: () => { opened += 1; }, onState: () => {} });
  t.after(() => wake.setEnabled(false));
  assert.equal(sessions.length, 0);
  wake.setEnabled(true);
  await delay(0);
  assert.equal(opened, 0);
  await delay(300);
  assert.equal(opened, 1);
  await delay(300);
  assert.equal(sessions.length, 2);
  wake.setPaused(false);
  await delay(0);
  assert.equal(opened, 2);
});

test('stops wake listening when microphone permission is blocked', async t => {
  const { sessions } = browser(t, { events: [{ code: 'not-allowed' }] });
  const states = [];
  const wake = createWakeListener({ onWake: () => assert.fail('Opened with microphone blocked'), onState: state => states.push(state) });
  wake.setEnabled(true);
  await delay(300);
  assert.equal(sessions.length, 1);
  assert.equal(wake.enabled, false);
  assert.match(states.at(-1).message, /Allow microphone access/);
});

test('resumes wake listening when the browser restores a page', async t => {
  const { sessions } = browser(t, { events: [] });
  const wake = createWakeListener({ onWake: () => {}, onState: () => {} });
  try {
    wake.setEnabled(true);
    assert.equal(sessions.length, 1);
    window.dispatchEvent(new Event('pagehide'));
    await delay(300);
    assert.equal(sessions.length, 1);
    window.dispatchEvent(new Event('pageshow'));
    assert.equal(sessions.length, 2);
    wake.setEnabled(false);
    window.dispatchEvent(new Event('pagehide'));
    window.dispatchEvent(new Event('pageshow'));
    assert.equal(sessions.length, 2);
  } finally {
    wake.dispose();
  }
});
