import { currentRoute, findTarget } from '../dom/context.js';
import * as voice from '../voice/voice.js';
import { icon } from './icons.js';
import { api as request, mountChat } from './chat.js';

export function mountLara({ app, appName = 'Application', host, navigate }) {
  const widget = document.createElement('aside');
  widget.className = 'lara';
  widget.setAttribute('aria-label', 'Lara assistant');
  widget.innerHTML = `
    <div class="lara-panel" id="lara-panel" hidden>
      <header class="lara-header"><span class="lara-logo">${icon('spark')}</span><div><strong>Ask LARA</strong><small>In-app assistant</small></div>
      <button type="button" data-hide aria-label="Minimize LARA">${icon('minus')}</button></header>
      <nav class="lara-views" aria-label="LARA sections">
        <button type="button" data-view="ask" aria-controls="lara-ask" aria-pressed="true">Ask</button>
        <button type="button" data-view="guides" aria-controls="lara-guides" aria-pressed="false">Guides</button>
      </nav>
      <div class="lara-body" hidden><div class="lara-message" aria-live="polite"></div><div class="lara-controls"></div></div>
      <div class="lara-chat" id="lara-ask"></div>
      <div class="lara-guide-list" id="lara-guides" hidden></div>
    </div>
    <div class="lara-launcher-row">
      <button type="button" class="lara-wake" aria-pressed="false" hidden>${icon('mic')}<span>Enable Hey LARA</span></button>
      <button type="button" class="lara-launcher" aria-expanded="false" aria-controls="lara-panel">${icon('spark')}<span>Ask LARA</span></button>
    </div>
    <p class="lara-wake-status" role="status" hidden></p>`;
  document.body.append(widget);
  const panel = widget.querySelector('.lara-panel');
  const bubble = widget.querySelector('.lara-launcher');
  const wakeButton = widget.querySelector('.lara-wake');
  const wakeStatus = widget.querySelector('.lara-wake-status');
  const wake = voice.createWakeListener?.({
    onWake: () => setOpen(true),
    onState: ({ enabled, message }) => {
      wakeButton.setAttribute('aria-pressed', String(enabled));
      wakeButton.querySelector('span').textContent = enabled ? 'Disable Hey LARA' : 'Enable Hey LARA';
      wakeStatus.textContent = message;
      wakeStatus.hidden = !message;
    }
  });
  wakeButton.hidden = !wake || !voice.voiceAvailable();
  wakeButton.addEventListener('click', () => wake?.setEnabled(!wake.enabled));
  const message = widget.querySelector('.lara-message');
  const guidePanel = widget.querySelector('.lara-body');
  const chat = widget.querySelector('.lara-chat');
  const views = widget.querySelector('.lara-views');
  const guides = widget.querySelector('.lara-guide-list');
  const controls = widget.querySelector('.lara-controls');
  let session;
  let busy = false;
  let chatMounted = false;
  let transitions = Promise.resolve();
  let target;
  let view = 'ask';
  const ongoing = () => ['active', 'paused'].includes(session?.status);

  function highlight(scroll = false) {
    target?.classList.remove('lara-target');
    target = !panel.hidden && session?.status === 'active' ? findTarget(host, session.step) : null;
    document.body.classList.toggle('lara-guiding', Boolean(target));
    if (target) {
      target.classList.add('lara-target');
      if (scroll) target.scrollIntoView({ block: 'nearest' });
    }
  }

  function addButton(parent, label, callback, symbol) {
    const button = document.createElement('button');
    button.type = 'button';
    if (symbol) button.innerHTML = icon(symbol);
    button.append(document.createTextNode(label));
    button.addEventListener('click', callback);
    parent.append(button);
  }

  function render(note, scroll = false) {
    highlight(scroll);
    if (panel.hidden) return;
    controls.replaceChildren();
    message.replaceChildren();
    message.classList.toggle('guided', ongoing());
    views.hidden = ongoing();
    chat.hidden = ongoing() || view !== 'ask';
    guides.hidden = ongoing() || view !== 'guides';
    guidePanel.hidden = !ongoing() && !note && !session;
    if (ongoing()) {
      const progress = document.createElement('strong');
      progress.className = 'lara-progress';
      progress.textContent = `Step ${session.index + 1} of ${session.total} · ${session.title}`;
      const instruction = document.createElement('p');
      instruction.textContent = session.status === 'paused' ? 'Your guide is paused. Resume when you’re ready.' : session.step.instruction;
      message.append(progress, instruction);
      if (note || (session.status === 'active' && !target)) {
        const help = document.createElement('p');
        help.className = 'lara-help';
        help.textContent = note ?? 'The expected control is on a different screen or currently unavailable.';
        message.append(help);
      }
      if (session.status === 'active' && !target && currentRoute(host) !== session.step.route && navigate) {
        addButton(controls, 'Open expected screen', () => navigate(session.step.route));
      }
      if (window.speechSynthesis && session.status === 'active') addButton(controls, 'Read step', () => voice.speak(session.step.instruction), 'sound');
      addButton(controls, session.status === 'paused' ? 'Resume' : 'Pause', () => event({ action: session.status === 'paused' ? 'resume' : 'pause' }));
      addButton(controls, 'End guide', () => event({ action: 'cancel' }));
      return;
    }
    message.textContent = note ?? (session?.status === 'completed' ? `Done! You completed “${session.title}”.`
      : session?.status === 'cancelled' ? 'Walkthrough ended.' : '');
  }

  async function loadGuides() {
    guides.replaceChildren();
    const status = document.createElement('p');
    status.setAttribute('role', 'status');
    status.textContent = 'Loading guides…';
    guides.append(status);
    try {
      const titles = await request(`/api/guides?app=${encodeURIComponent(app)}`);
      if (status.parentNode !== guides) return;
      status.textContent = titles.length ? 'Choose a guide to start a walkthrough.' : 'No published guides for this application yet.';
      for (const title of titles) addButton(guides, title, () => start(title), 'play');
    } catch {
      if (status.parentNode !== guides) return;
      status.textContent = 'Could not load guides.';
      addButton(guides, 'Try again', loadGuides);
    }
  }

  views.addEventListener('click', event => {
    const button = event.target.closest('[data-view]');
    if (!button || view === button.dataset.view) return;
    view = button.dataset.view;
    for (const tab of views.querySelectorAll('[data-view]')) tab.setAttribute('aria-pressed', String(tab === button));
    render();
    if (view === 'guides') loadGuides();
  });

  async function start(query) {
    if (busy || ongoing()) return;
    busy = true;
    render('Finding your guide…');
    try {
      session = await request('/api/sessions', { app, query });
      render(undefined, true);
    } catch (error) { render(error.message); } finally { busy = false; }
  }

  async function event(input) {
    if (busy || !ongoing()) return;
    busy = true;
    try {
      const next = await request(`/api/sessions/${session.id}/events`, { ...input, index: session.index });
      session = next;
      render(next.message, next.accepted);
    } catch (error) { render(error.message); } finally { busy = false; }
  }

  function setOpen(open) {
    panel.hidden = !open;
    wake?.setPaused(open);
    bubble.setAttribute('aria-expanded', String(open));
    render();
    if (open) {
      if (!chatMounted) {
        mountChat(chat, { apps: [{ id: app, name: appName }], compact: true, onWalkthrough: start });
        chatMounted = true;
      }
      if (ongoing()) widget.querySelector('[data-hide]').focus();
      else if (view === 'ask') chat.querySelector('textarea')?.focus();
      else views.querySelector('[data-view="guides"]').focus();
    } else bubble.focus();
  }

  bubble.addEventListener('click', () => setOpen(panel.hidden));
  widget.querySelector('[data-hide]').addEventListener('click', () => setOpen(false));
  widget.addEventListener('keydown', e => { if (e.key === 'Escape' && !panel.hidden) setOpen(false); });
  function capture(action, id) {
    if (panel.hidden || session?.status !== 'active' || !session.step || !id) return;
    const input = { route: currentRoute(host), target: id, action };
    transitions = transitions.then(() => event(input));
  }

  host.addEventListener('click', e => {
    const element = e.target.closest('[data-lara]');
    if (element && session?.step?.action === 'click') capture('click', element.dataset.lara);
  }, true);
  host.addEventListener('focusout', e => {
    const element = e.target;
    if (session?.step?.action === 'valid' && element.matches('[data-lara]') && element.validity?.valid) capture('valid', element.dataset.lara);
  });
  host.addEventListener('submit', e => {
    const focused = document.activeElement;
    if (session?.step?.action === 'valid' && e.target.contains(focused)
      && focused.dataset.lara === session.step.target && focused.validity?.valid) {
      capture('valid', focused.dataset.lara);
    }
  }, true);
  document.addEventListener('lara:route', () => render(undefined, true));
  document.addEventListener('lara:success', e => capture('success', e.detail?.target));
  // Setup reporting must not interrupt chat or an active walkthrough.
  request('/api/sdk/check', { app, page: location.origin + location.pathname }).catch(() => {});
}
