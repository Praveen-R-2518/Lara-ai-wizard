import { icon } from '/sdk/ui/icons.js';
import { api, escapeHtml as esc, mountChat, mountChatPopup } from '/sdk/ui/chat.js';
import { appUrl, applicationDirectory, applicationWorkspace, demoLauncher, directoryResults, button, date, link, tabs, workflowTable, label, pill } from './workspace.js';

const root = document.querySelector('#workspace');
const dialog = document.querySelector('#dialog');
const toast = document.querySelector('#toast');
let applications;
let applicationsError;
let info;
let cleanupChat;
let cleanupPopup;
let chatContext;
let revision = 0;
let toastTimer;
let returnFocus;
let focusSetupFor;

const navLink = (title, symbol, href, selected) =>
  `<a class="nav-link" href="${href}" ${selected ? 'aria-current="page"' : ''}>${icon(symbol)}<span>${title}</span></a>`;
const bell = '<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9M10 21h4"/></svg>';

function getRoute() {
  const [view, second, third] = location.hash.slice(1).split('/');
  if (view === 'conversations') return { view, app: second };
  if (view === 'applications' || (view === 'demo' && second)) {
    return { view: 'applications', app: second, tab: Object.hasOwn(tabs, third) ? third : 'details', legacy: view === 'demo' };
  }
  if (view === 'demo') return { view };
  return { view: 'overview' };
}

function overview() {
  return `<section class="overview-hero">
    <div class="orbit-art" aria-hidden="true"></div>
    <div class="hero-copy"><div class="hero-kicker">${icon('spark')} Your in-app AI assistant</div>
      <h1>Meet LARA<span>.</span></h1>
      <p>Ask a question about your application. Get a clear answer, find the right screen, or follow a step-by-step walkthrough.</p>
      <div class="actions">${link('Start a conversation', 'chat', '#conversations', 'hero-primary')}
      ${link('Explore the demo', 'arrow', '#demo', 'hero-secondary')}</div></div>
  </section>
  <section class="about-lara" aria-labelledby="about-lara-title">
    <div class="section-intro"><h2 id="about-lara-title">What LARA can do</h2><p>Get help while you work, with answers that use the application you’ve chosen.</p></div>
    <div class="feature-grid">
      <article class="feature card"><span class="tile">${icon('chat')}</span><h3>Answer in chat</h3><p>Ask how a feature works or where to find it. Pick up past conversations whenever you need them.</p></article>
      <article class="feature card"><span class="tile ice">${icon('target')}</span><h3>Guide you on screen</h3><p>Start a published walkthrough to highlight the relevant controls and verify your progress.</p></article>
      <article class="feature card"><span class="tile">${icon('book')}</span><h3>Use your app’s knowledge</h3><p>LARA draws on analyzed screens, documented answers, and approved workflows for each application.</p></article>
    </div>
  </section>`;
}

function shell(path, content) {
  const name = { overview: 'Overview', conversations: 'Conversations', applications: 'Applications', demo: 'DEMO Application' }[path.view];
  return `<div class="shell"><aside class="sidebar">
    <a class="brand" href="#overview"><span class="brand-icon">${icon('spark')}</span><span>LARA<small>In-app AI assistant</small></span></a>
    <nav class="nav-primary" aria-label="Workspace">${navLink('Overview', 'home', '#overview', path.view === 'overview')}${navLink('Applications', 'apps', '#applications', path.view === 'applications')}${navLink('Conversations', 'chat', '#conversations', path.view === 'conversations')}${navLink('Demo apps', 'play', '#demo', path.view === 'demo')}</nav>
    <div class="sidebar-bottom">
    <div class="account"><span class="avatar">TS</span><span><strong>Team Slytherin</strong><small>Local workspace</small></span></div></div>
    </aside><div class="main-shell"><header class="topbar"><div class="crumb"><span>Workspace</span>${icon('chevron')}<strong>${name}</strong></div>
      <div class="actions header-actions"><a class="top-chat" href="#conversations" aria-label="AI assistant">${icon('chat')} <span>AI assistant</span></a>
      <button class="btn outline alert-button" type="button" data-alerts aria-label="Alerts" title="Alerts">${bell}</button>
      <details class="action-menu"><summary class="btn outline">Workspace menu ${icon('chevron')}</summary><nav class="menu-panel" aria-label="Workspace shortcuts">
        <a href="#overview">Overview</a><a href="#applications">Applications</a><a href="#conversations">Conversations</a><a href="#demo">Demo apps</a>
      </nav></details></div>
    </header><main class="content ${path.view === 'conversations' ? 'conversation-content' : ''}">${content}</main></div></div>`;
}

function paint(path, content) {
  cleanupChat?.();
  cleanupChat = undefined;
  root.innerHTML = shell(path, content);
  const tab = root.querySelector('.app-tabs [aria-current]');
  if (tab && tab.offsetLeft + tab.offsetWidth > tab.parentElement.clientWidth) {
    tab.parentElement.scrollLeft = tab.offsetLeft - 10;
  }
}

function loadError(message, retry, back = '') {
  return `${back}<section class="card inset"><h2>${message}</h2>
    <div class="actions">${button('Try again', 'clock', 'outline', retry)}</div></section>`;
}

function loadApplication(app) {
  return api(`/api/application?app=${encodeURIComponent(app)}`);
}

function paintApplication(path, result) {
  info = result;
  applications = applications.map(app => app.id === result.app.id ? { ...app, ...result.app } : app);
  paint(path, applicationWorkspace(result, path.tab));
}

async function copySdkSnippet(control) {
  const panel = control.closest('.sdk-install');
  const snippet = panel.querySelector('.sdk-snippet');
  const status = panel.querySelector('[data-sdk-copy-status]');
  try {
    await navigator.clipboard.writeText(snippet.value);
    status.textContent = 'SDK snippet copied.';
  } catch {
    snippet.focus();
    snippet.select();
    status.textContent = 'Snippet selected. Press Ctrl+C or Command+C to copy.';
  }
}

async function refreshSdkCheck(control) {
  const path = getRoute();
  const status = control.closest('.sdk-install').querySelector('[data-sdk-status]');
  control.disabled = true;
  status.textContent = 'Checking widget connection…';
  try {
    const result = await loadApplication(path.app);
    if (!control.isConnected) return;
    paintApplication(path, result);
    if (!result.app.setup?.sdk_checked) {
      root.querySelector('[data-sdk-status]').textContent =
        'No check-in yet. Open the registered website, look for Ask LARA, then refresh the connection check.';
    }
    root.querySelector('[data-check-sdk]').focus({ preventScroll: true });
  } catch {
    status.textContent = 'Could not check the connection. Try again.';
  } finally {
    control.disabled = false;
  }
}

async function show() {
  const current = ++revision;
  const path = getRoute();
  if (path.legacy) history.replaceState(null, '', appUrl(path.app, path.tab));
  info = null;
  if (path.view === 'overview') {
    paint(path, overview());
    return;
  }
  if (!applications) {
    paint(path, applicationsError
      ? loadError('Could not load applications', 'data-retry-applications')
      : '<p class="empty" role="status">Loading applications…</p>');
    return;
  }
  if (path.view === 'conversations') {
    paint(path, `<div class="page-heading"><div><h1>Conversations</h1><p>Ask LARA about a registered application.</p></div></div><div id="full-chat"></div>`);
    chatContext = applications.some(app => app.id === path.app) ? path.app : chatContext;
    cleanupChat = mountChat(root.querySelector('#full-chat'), { apps: applications, appId: chatContext, onApp: id => {
      chatContext = id;
      history.replaceState(null, '', `#conversations/${encodeURIComponent(id)}`);
    } });
    return;
  }
  if (path.view === 'demo') {
    paint(path, demoLauncher(applications));
    return;
  }
  if (!path.app) {
    paint(path, applicationDirectory(applications));
    return;
  }
  paint(path, '<p class="empty" role="status">Loading application…</p>');
  try {
    const result = await loadApplication(path.app);
    if (current !== revision) return;
    paintApplication(path, result);
    if (focusSetupFor === result.app.id && path.tab === 'details') {
      focusSetupFor = undefined;
      root.querySelector('.sdk-install')?.focus();
    }
  } catch {
    if (current === revision) paint(path, loadError('Could not load application details', 'data-retry-details',
      '<a class="back-link" href="#applications">← All applications</a>'));
  }
}

function showToast(message) {
  toast.textContent = message;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { toast.textContent = ''; }, 4500);
}

function openDialog(content, source) {
  returnFocus = source;
  dialog.innerHTML = content;
  dialog.showModal();
}
dialog.addEventListener('close', () => { if (returnFocus?.isConnected) returnFocus.focus(); });
dialog.addEventListener('cancel', event => {
  if (dialog.querySelector('#delete-application-form button[type="submit"]:disabled')) event.preventDefault();
});

async function loadAlerts() {
  const feed = dialog.querySelector('[data-alert-feed]');
  feed.innerHTML = '<p role="status">Loading alerts…</p>';
  try {
    const { activity } = await api('/api/dashboard');
    feed.innerHTML = activity.length ? `<ul class="app-activity">${activity.map(item =>
      `<li><span class="tile">${icon(item.icon)}</span><div><strong>${esc(item.title)}</strong><p>${esc(item.detail)}</p></div>
        <time datetime="${esc(item.created)}">${date(item.created)}</time></li>`).join('')}</ul>` : '<p>No alerts yet.</p>';
  } catch {
    feed.innerHTML = `<p role="alert">Could not load alerts.</p>${button('Try again', 'clock', 'outline', 'data-retry-alerts')}`;
  }
}

const formError = '<p class="form-error" role="alert" hidden></p>';
function register(source) {
  openDialog(`<h2 id="dialog-title">Register application</h2><p>Register your website to get a LARA SDK snippet for it.</p>
    <form id="register-form" novalidate><label>Application name<input name="name" maxlength="80" required autofocus aria-describedby="register-name-error"></label>
      <p id="register-name-error" class="form-error" role="alert" hidden></p>
      <label>Base URL<input name="url" type="url" placeholder="http://localhost:3000" required aria-describedby="register-url-error"></label>
      <p id="register-url-error" class="form-error" role="alert" hidden></p>
      ${formError}<div class="actions"><button class="btn primary">Register application</button>${button('Cancel', 'close', 'outline', 'data-close')}</div></form>`, source);
}

function confirmApplicationDeletion(app, source) {
  openDialog(`<h2 id="dialog-title">Delete application?</h2>
    <p>This permanently removes <strong>${esc(app.name)}</strong> and its source revisions, workflows, conversations, and guidance history from LARA. Your website files stay as they are.</p>
    <form id="delete-application-form" data-app="${esc(app.id)}">
      ${formError}<div class="actions"><button class="btn outline" type="button" data-close autofocus>Cancel</button>
      <button class="btn danger" type="submit">Delete application</button></div>
    </form>`, source.closest('.action-menu').querySelector('summary'));
}

function importSource(app, source) {
  openDialog(`<h2 id="dialog-title">Import application source</h2><p>Choose a UTF-8 HTML file up to 1 MB for ${esc(app.name)}. The import stages a revision for review.</p>
    <form id="source-form" data-app="${esc(app.id)}"><label>HTML file<input name="source" type="file" accept=".html,.htm,text/html" required></label>
      ${formError}<div class="actions"><button class="btn primary">Stage revision</button>${button('Cancel', 'close', 'outline', 'data-close')}</div></form>`, source);
}

async function showStaged(app, result) {
  showToast(`Revision #${result.revision} staged for review.`);
  const next = appUrl(app, 'source');
  if (location.hash === next) await show();
  else location.hash = next;
}

function workflowDetails(item, source) {
  const next = { 'under-review': ['Approve workflow', 'approved'], approved: ['Publish workflow', 'published'],
    published: ['Return to review', 'under-review'] }[item.status];
  const action = next && (item.verification.valid || next[1] === 'under-review')
    ? button(next[0], 'check', 'primary', `data-id="${esc(item.id)}" data-next="${next[1]}"`) : '';
  const versions = item.versions ?? [{ version: item.version, title: item.title, step_count: item.steps.length, recorded: item.updated }];
  openDialog(`<h2 id="dialog-title">${esc(item.title)}</h2><p>Version ${item.version} · ${pill(item.status)}</p>
    <div class="dialog-sections" role="group" aria-label="Workflow sections">
      ${['Steps', 'Verification', 'Versions'].map((section, index) => `<button type="button" class="btn outline" data-workflow-section="${index}" aria-controls="workflow-section-${index}" aria-pressed="${index === 0}">${section}</button>`).join('')}</div>
    <section id="workflow-section-0" data-workflow-panel><ol class="step-list">${item.steps.map(step => `<li>${esc(step.instruction)}<small>${esc(step.route)} / ${esc(step.target)} · ${esc(label(step.action))}</small></li>`).join('')}</ol></section>
    <section id="workflow-section-1" data-workflow-panel hidden><p>${item.verification.valid ? 'All annotated targets passed source validation.' : esc(item.verification.issues.join(' '))}</p></section>
    <section id="workflow-section-2" data-workflow-panel hidden><div class="table-wrap"><table><thead><tr><th>Version</th><th>Title</th><th>Steps</th><th>Recorded</th></tr></thead>
      <tbody>${versions.map(version => `<tr><td>${version.version}${version.version === item.version ? ' (current)' : ''}</td><td>${esc(version.title)}</td><td>${version.step_count}</td><td>${date(version.recorded)}</td></tr>`).join('')}</tbody></table></div></section>
    ${formError}<div class="actions">${action}${button('Close', 'close', 'outline', 'data-close')}</div>`, source);
}

function renderFiltered() {
  const list = root.querySelector('#workflow-table');
  const search = root.querySelector('#search')?.value.toLowerCase().trim();
  const status = root.querySelector('#status')?.value;
  if (list && info) list.innerHTML = workflowTable(info.workflows.filter(item =>
    (!status || item.status === status) && item.title.toLowerCase().includes(search)));
}

function displayError(error) {
  const form = dialog.open && dialog.querySelector('#register-form');
  if (form && error.fields) {
    let first;
    for (const name of ['name', 'url']) {
      if (!error.fields[name]) continue;
      const input = form.elements[name];
      const message = form.querySelector(`#register-${name}-error`);
      message.textContent = error.fields[name];
      message.hidden = false;
      input.setAttribute('aria-invalid', 'true');
      first ??= input;
    }
    if (first) { first.focus(); return; }
  }
  const region = dialog.open && dialog.querySelector('.form-error:not([id])');
  if (region) { region.hidden = false; region.textContent = error.message; }
  else showToast(error.message);
}

async function loadApps() {
  applications = undefined;
  applicationsError = false;
  if (getRoute().view !== 'overview') show();
  try {
    applications = await api('/api/applications');
    cleanupPopup?.();
    cleanupPopup = mountChatPopup(applications, () => getRoute().app ?? chatContext);
  } catch {
    applicationsError = true;
  }
  if (getRoute().view !== 'overview') await show();
}

window.addEventListener('hashchange', () => {
  window.scrollTo(0, 0);
  show();
});
window.addEventListener('pageshow', event => { if (event.persisted) loadApps(); });
root.addEventListener('input', event => {
  if (event.target.matches('#search, #status')) renderFiltered();
  if (event.target.matches('#app-search, #app-status')) {
    const search = root.querySelector('#app-search').value.trim().toLowerCase();
    const status = root.querySelector('#app-status').value;
    root.querySelector('#application-results').innerHTML = directoryResults(applications, search, status);
  }
});
root.addEventListener('click', event => {
  const menu = event.target.closest('.action-menu');
  for (const open of root.querySelectorAll('.action-menu[open]')) if (open !== menu || event.target.closest('a, button')) open.open = false;
});
document.addEventListener('click', async event => {
  const control = event.target.closest('button');
  if (!control) return;
  if ('alerts' in control.dataset) {
    openDialog(`<h2 id="dialog-title">Alerts</h2><div data-alert-feed></div>
      <div class="actions">${button('Close', 'close', 'outline', 'data-close')}</div>`, control);
    return loadAlerts();
  }
  if ('retryAlerts' in control.dataset) return loadAlerts();
  if ('workflowSection' in control.dataset) {
    const index = Number(control.dataset.workflowSection);
    dialog.querySelectorAll('[data-workflow-section]').forEach((tab, position) => tab.setAttribute('aria-pressed', String(position === index)));
    dialog.querySelectorAll('[data-workflow-panel]').forEach((panel, position) => { panel.hidden = position !== index; });
    return;
  }
  if ('retryApplications' in control.dataset) return loadApps();
  if ('retryDetails' in control.dataset) return show();
  if ('copySdk' in control.dataset) return copySdkSnippet(control);
  if ('checkSdk' in control.dataset) return refreshSdkCheck(control);
  if ('close' in control.dataset) return dialog.close();
  if ('register' in control.dataset) return register(control);
  if ('deleteApp' in control.dataset && info) return confirmApplicationDeletion(info.app, control);
  if (control.dataset.import && info) return importSource(info.app, control);
  if (control.dataset.applySource && info) {
    openDialog(`<h2 id="dialog-title">Apply source revision?</h2>
      <p>Applying changes updates the knowledge base. Changed workflows and workflows with changed controls return to review. If the file includes workflow definitions, removed workflows are archived.</p>
      ${formError}<div class="actions">${button('Confirm apply revision', 'check', 'primary',
        `data-confirm-source="${esc(control.dataset.applySource)}" data-app="${esc(info.app.id)}"`)}
      ${button('Cancel', 'close', 'outline', 'data-close')}</div>`, control);
    return;
  }
  if (control.dataset.workflow && info) return workflowDetails(info.workflows.find(item => item.id === control.dataset.workflow), control);
  if (!control.dataset.analyze && !control.dataset.next && !control.dataset.confirmSource) return;
  control.disabled = true;
  try {
    if (control.dataset.analyze) {
      const result = await api('/api/analyze', { id: control.dataset.analyze });
      return await showStaged(control.dataset.analyze, result);
    } else if (control.dataset.confirmSource) {
      await api('/api/analyze/apply', { app: control.dataset.app, revision: Number(control.dataset.confirmSource) });
      dialog.close();
      showToast('Source revision applied.');
    } else {
      await api('/api/workflows/status', { id: control.dataset.id, status: control.dataset.next });
      dialog.close();
      showToast(`Workflow is now ${label(control.dataset.next).toLowerCase()}.`);
    }
    await show();
  } catch (error) { displayError(error); } finally { control.disabled = false; }
});

dialog.addEventListener('submit', async event => {
  event.preventDefault();
  const form = event.target;
  const submit = form.querySelector('button[type="submit"], button:not([type])');
  const cancel = form.id === 'delete-application-form' ? form.querySelector('[data-close]') : null;
  submit.disabled = true;
  if (cancel) cancel.disabled = true;
  for (const error of form.querySelectorAll('.form-error')) error.hidden = true;
  for (const input of form.querySelectorAll('[aria-invalid]')) input.removeAttribute('aria-invalid');
  try {
    if (form.id === 'delete-application-form') {
      const { id } = await api('/api/applications/delete', { id: form.dataset.app });
      if (chatContext === id) chatContext = undefined;
      dialog.close();
      showToast('Application deleted.');
      location.hash = '#applications';
      await loadApps();
    } else if (form.id === 'source-form') {
      const file = form.elements.source.files[0];
      if (!file?.size || file.size > 1024 * 1024 || !/\.html?$/i.test(file.name)) {
        throw new Error('Choose a non-empty .html or .htm file up to 1 MB.');
      }
      let source;
      try { source = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer()); }
      catch { throw new Error('Save the HTML file with UTF-8 encoding and upload it again.'); }
      const result = await api('/api/analyze', { id: form.dataset.app, source });
      dialog.close();
      await showStaged(form.dataset.app, result);
    } else {
      const { id } = await api('/api/applications', Object.fromEntries(new FormData(form)));
      dialog.close();
      showToast('Application registered. Your SDK snippet is ready.');
      focusSetupFor = id;
      location.hash = appUrl(id);
      await loadApps();
    }
  } catch (error) { displayError(error); } finally {
    submit.disabled = false;
    if (cancel) cancel.disabled = false;
  }
});

if (getRoute().view === 'overview') show();
loadApps();
