import { icon } from '/sdk/ui/icons.js';
import { escapeHtml as esc } from '/sdk/ui/chat.js';

export const label = value => String(value ?? '').replace(/(^|-)(\w)/g, (_, start, letter) => (start ? ' ' : '') + letter.toUpperCase());
export const date = value => value ? new Intl.DateTimeFormat(undefined,
  { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }).format(new Date(value)) : '—';
export const pill = value => `<span class="pill ${esc(value)}">${esc(label(value))}</span>`;
export const button = (text, symbol, type = 'outline', attrs = '') =>
  `<button class="btn ${type}" type="button" ${attrs}>${icon(symbol)}${text}</button>`;
export const link = (text, symbol, href, type = 'outline') =>
  `<a class="btn ${type}" href="${esc(href)}">${icon(symbol)}${text}</a>`;
export const appUrl = (app, tab = 'details') => `#applications/${encodeURIComponent(app)}/${tab}`;
const setupLabels = { 'needs-analysis': 'Needs analysis', 'needs-workflow': 'Needs published workflow', 'needs-sdk': 'Needs SDK check', live: 'Live' };
const setupStatus = app => app.setup?.status ?? (app.analyzed ? 'needs-workflow' : 'needs-analysis');
const setupBadge = app => `<span class="pill setup-status ${setupStatus(app)}">${setupLabels[setupStatus(app)]}</span>`;

export const tabs = {
  details: ['Details', 'apps'],
  source: ['Source analysis', 'scan'],
  knowledge: ['Knowledge base', 'book'],
  workflows: ['Workflows', 'workflow'],
  sessions: ['Guidance sessions', 'sessions'],
  activity: ['Activity', 'clock']
};

const empty = message => `<p class="empty">${message}</p>`;
const cardHeader = (name, detail) => `<header class="card-header"><h2>${name}</h2><p>${detail}</p></header>`;
const table = (columns, rows) => `<div class="table-wrap"><table><thead><tr>${columns.map(title => `<th scope="col">${title}</th>`).join('')}</tr></thead><tbody>${rows.join('')}</tbody></table></div>`;

function applicationCards(apps, action, emptyMessage = 'No applications are registered yet.') {
  return apps.length ? `<div class="app-grid">${apps.map((app, index) => `<article class="app-card card">
      <div class="app-card-top"><span class="tile ${index % 2 ? 'ice' : ''}">${icon(index % 2 ? 'layers' : 'apps')}</span><span class="app-kind">${app.built_in ? 'Demo host' : 'Registered host'}</span></div>
      <h2>${esc(app.name)}</h2><p>${esc(app.built_in ? (app.id === 'demo-shop' ? 'Sample storefront and checkout tasks.' : 'Sample customer directory and contact management.') : app.url)}</p>
      <div class="app-card-actions">${action(app)}</div>
    </article>`).join('')}</div>` : empty(emptyMessage);
}

export function applicationDirectory(apps) {
  return `<div class="page-heading"><div><h1>Applications</h1><p>View the details, knowledge, and guidance for each registered application.</p></div>
    ${button('Register application', 'plus', 'primary', 'data-register')}</div>
    <div class="filter application-filter"><input type="search" id="app-search" aria-label="Search applications by name or URL" placeholder="Search by name or URL…">
      <select id="app-status" aria-label="Setup status"><option value="">All setup statuses</option>
      ${Object.entries(setupLabels).map(([value, title]) => `<option value="${value}">${title}</option>`).join('')}</select></div>
    <div id="application-results">${directoryResults(apps)}</div>`;
}

export function directoryResults(apps, search = '', status = '') {
  const matching = apps.filter(app => (!status || setupStatus(app) === status)
    && [app.name, app.url].some(value => value.toLowerCase().includes(search)));
  return applicationCards(matching, app =>
    link('View application', 'arrow', appUrl(app.id), 'flat') + setupBadge(app),
    apps.length ? 'No applications match your search and status filter.' : undefined);
}

export function demoLauncher(apps) {
  return `<div class="page-heading"><div><h1>DEMO Application</h1><p>Start an application or register a new host.</p></div>
    ${button('Register application', 'plus', 'primary', 'data-register')}</div>
    ${applicationCards(apps, app => link('Start application', 'play', app.url))}`;
}

function details({ app, routes, knowledge, workflows, applied, runs }) {
  const last = applied === undefined ? runs[0] : (applied ? { analyzed: applied } : undefined);
  const counts = [
    ['layers', routes.length, 'Analyzed screens'],
    ['target', routes.reduce((sum, route) => sum + route.targets.length, 0), 'Annotated controls'],
    ['workflow', workflows.filter(item => item.status === 'published').length, 'Published workflows'],
    ['chat', (knowledge.answers ?? []).length, 'Documented answers']
  ];
  return `${setupChecklist(app, last, workflows)}
    <div class="app-counts">${counts.map(([symbol, total, text]) => `<div class="card count"><span class="tile">${icon(symbol)}</span><div><strong>${total}</strong><p>${text}</p></div></div>`).join('')}</div>
    <div class="detail-grid"><section class="card inset"><h2>Application profile</h2><p>${esc(knowledge.description || 'Import annotated source to add an application description and teach LARA about this app.')}</p>
      <dl><div><dt>Application ID</dt><dd><code>${esc(app.id)}</code></dd></div><div><dt>Host URL</dt><dd><a href="${esc(app.url)}">${esc(app.built_in ? location.origin + app.url : app.url)}</a></dd></div>
        <div><dt>Registered</dt><dd>${date(app.created)}</dd></div><div><dt>SDK</dt><dd>${app.built_in ? 'Embedded in host' : 'Available for integration'}</dd></div></dl></section>
    ${sourceOverview(app, last)}</div>`;
}

function setupChecklist(app, last, workflows) {
  const setup = app.setup ?? { status: last ? (workflows.some(item => item.status === 'published') ? 'needs-sdk' : 'needs-workflow') : 'needs-analysis' };
  const steps = [
    ['registered', 'Register application', 'This application is registered.', ''],
    ['needs-analysis', 'Analyze source', last ? `Analyzed ${date(last.analyzed)}` : 'Import or analyze source to build the knowledge base.', link('Source analysis', 'scan', appUrl(app.id, 'source'))],
    ['needs-workflow', 'Publish a workflow', workflows.some(item => item.status === 'published') ? 'A published workflow is available.' : 'Approve and publish a workflow so users can start a guide.', link('View workflows', 'workflow', appUrl(app.id, 'workflows'))],
    ['needs-sdk', 'Check the SDK', setup.sdk_checked ? `Last checked ${date(setup.sdk_checked)}` :
      `Mount the LARA widget with application ID ${app.id}, then open the registered host and refresh the check.`,
      link('Open host to check SDK', 'external', app.url) + button('Refresh SDK check', 'clock', 'outline', 'data-retry-details')]
  ];
  return `<section class="card inset setup-checklist"><header><h2>Application setup</h2>${setupBadge({ ...app, setup })}</header>
    <ol>${steps.map(([key, title, description, action]) => {
      const current = key === setup.status;
      const complete = key === 'registered' || (key === 'needs-analysis' && last) ||
        (key === 'needs-workflow' && workflows.some(item => item.status === 'published')) || (key === 'needs-sdk' && setup.sdk_checked);
      return `<li ${current ? 'class="setup-next" tabindex="-1" aria-current="step"' : ''}>
        <div><strong>${title}</strong><span>${current ? 'Next step' : complete ? 'Complete' : 'Pending'}</span></div>
        <p>${esc(description)}</p>${current ? `<div class="actions">${action}</div>` : ''}</li>`;
    }).join('')}</ol></section>`;
}

function sourceActions(app) {
  return app.built_in ? button('Analyze source', 'scan', 'outline', `data-analyze="${esc(app.id)}"`) :
    button('Import source', 'scan', 'primary', `data-import="${esc(app.id)}"`);
}

function sourceOverview(app, last) {
  return `<section class="card inset"><h2>Source analysis</h2><p>${last ? 'Review the detected screens, controls and documented answers.' : 'Upload an annotated HTML file to extract screens, controls and workflow candidates.'}</p>
      <dl><div><dt>Source</dt><dd>${app.built_in ? 'Bundled HTML' : 'HTML import'}</dd></div><div><dt>Last analyzed</dt><dd>${date(last?.analyzed)}</dd></div></dl>
      <div class="actions">${sourceActions(app)}
      ${last ? link('View knowledge', 'arrow', appUrl(app.id, 'knowledge'), 'flat') : ''}</div></section>`;
}

function changeList(changes) {
  if (!changes?.length) return '<p>No route or target changes recorded.</p>';
  return ['added', 'changed', 'removed'].map(kind => {
    const items = changes.filter(item => item.change === kind);
    return `<section><h3>${label(kind)} (${items.length})</h3>${items.length ? `<ul>${items.map(item =>
      `<li>${label(item.kind)} <code>${esc(item.route)}${item.target ? ' / ' + esc(item.target) : ''}</code>
        ${item.fields?.length ? `<small>${esc(item.fields.map(label).join(', '))}</small>` : ''}</li>`).join('')}</ul>` : '<p>None</p>'}</section>`;
  }).join('');
}

function sdkInstructions(app) {
  const example = `<link rel="stylesheet" href="/sdk/ui/chat.css">
<link rel="stylesheet" href="/sdk/ui/wizard.css">
<script type="module">
  import { mountLara } from '/sdk/ui/wizard.js';
  mountLara({
    app: ${JSON.stringify(app.id)},
    appName: ${JSON.stringify(app.name)},
    host: document.querySelector('#app')
  });
</script>`;
  return `<section class="card inset"><h2>SDK install and connection</h2>
    <details class="source-install"><summary>SDK install instructions</summary>
      <ol><li>Serve the SDK assets at <code>/sdk/</code> and proxy <code>/api/</code> to LARA from the registered host. Preserve the browser's Origin header.</li>
      <li>Add this snippet after the host content and replace <code>#app</code> with the host container. Keep the registered application ID.</li>
      <li>For client-side navigation, provide a navigation callback and dispatch <code>lara:route</code> after rendering the new screen.</li></ol>
      <pre><code>${esc(example)}</code></pre></details>
    <p role="status">${app.setup?.sdk_checked ? `Connection confirmed ${date(app.setup.sdk_checked)}.` : 'Waiting for the widget to start on the registered host.'}</p>
    <div class="actions source-actions"><a class="btn outline" href="${esc(app.url)}" target="_blank" rel="noopener">Open registered host</a>
      ${button('Refresh connection check', 'clock', 'outline', 'data-retry-details')}</div></section>`;
}

function source({ app, runs }) {
  const staged = runs.find(run => run.state === 'staged');
  return `<section class="card inset"><h2>Source options</h2><p>Upload annotated HTML to stage a revision for review.</p>
    <div class="actions source-actions">${button('Upload annotated HTML', 'scan', 'primary', `data-import="${esc(app.id)}"`)}
      ${app.built_in ? button('Analyze bundled HTML', 'book', 'outline', `data-analyze="${esc(app.id)}"`) : ''}</div></section>
    ${staged ? `<section class="card inset staged-source"><h2>Staged revision #${staged.id}</h2>
      <p>Review changes against the previous source revision before applying.</p><div class="source-diff">${changeList(staged.changes)}</div>
      ${button('Apply revision', 'check', 'primary', `data-apply-source="${staged.id}"`)}</section>` : ''}
    ${analysisRuns(runs)}${sdkInstructions(app)}`;
}

function analysisRuns(runs) {
  return `<section class="card">${cardHeader('Analysis history', 'Source revisions and their differences from the previous revision.')}
    ${runs.length ? table(['Revision', 'Analyzed', 'Source fingerprint', 'Screens', 'Workflows'], runs.map(run =>
      `<tr><td>${run.id ? `#${run.id} · ` : ''}${pill(run.state ?? 'applied')}${run.state && run.state !== 'staged' ?
        `<details class="source-history"><summary>View changes</summary>${changeList(run.changes)}</details>` : ''}</td>
        <td>${date(run.analyzed)}</td><td><code title="${esc(run.source_hash)}">${esc(run.source_hash.slice(0, 12))}</code></td><td>${run.route_count}</td><td>${run.workflow_count}</td></tr>`)) : empty('No analysis runs yet.')}</section>`;
}

function knowledge({ routes, knowledge }) {
  return `<section class="card">${cardHeader('Screen map', 'Routes, annotated UI elements, and links extracted from the latest analysis.')}
    ${routes.length ? `<div class="route-list">${routes.map(route => {
      const controls = route.controls ?? route.targets.map(id => ({ id, label: id, type: 'control' }));
      return `<details class="route"><summary>${icon('layers')}<strong>${esc(route.title ?? route.route)}</strong><code>${esc(route.route)}</code><span>${controls.length} controls</span>${icon('chevron')}</summary>
        ${controls.length ? table(['Control', 'Stable ID', 'Element', 'Links to'], controls.map(control =>
          `<tr><td>${esc(control.label)}</td><td><code>${esc(control.id)}</code></td><td>${esc(control.type)}</td><td>${esc(control.destination ?? '—')}</td></tr>`)) : empty('No annotated controls on this screen.')}</details>`;
    }).join('')}</div>` : empty('Analyze source to build a screen map.')}</section>
    <section class="card">${cardHeader('Documented answers', 'Questions LARA can answer from this application’s knowledge annotation.')}
    ${knowledge.answers?.length ? `<div class="faq-list">${knowledge.answers.map(item =>
      `<details><summary>${esc(item.question)}${icon('chevron')}</summary><p>${esc(item.answer)}</p></details>`).join('')}</div>` : empty('No answers have been documented for this application.')}</section>`;
}

export function workflowTable(workflows) {
  return workflows.length ? table(['Workflow', 'Status', 'Verification', 'Steps'], workflows.map(item => `<tr>
    <td><button class="text-button" data-workflow="${esc(item.id)}">${esc(item.title)}</button><small>Version ${item.version}</small></td>
    <td>${pill(item.status)}</td><td>${pill(item.verification.valid ? 'verified' : 'needs-review')}</td><td>${item.steps.length}</td></tr>`)) :
    empty('No workflows match this view.');
}

function workflowPanel({ workflows }) {
  return `<section class="card">${cardHeader('Workflow library', 'Inspect each workflow’s steps and source verification before publishing.')}
    <div class="filter"><input type="search" id="search" aria-label="Search workflows" placeholder="Search workflows…">
    <select id="status" aria-label="Workflow status"><option value="">All statuses</option>${['published', 'approved', 'under-review', 'archived'].map(status => `<option value="${status}">${label(status)}</option>`).join('')}</select></div>
    <div id="workflow-table">${workflowTable(workflows)}</div></section>`;
}

function sessions({ sessions }) {
  return `<section class="card">${cardHeader('Session history', 'Walkthrough outcomes and progress for this application.')}
  ${sessions.length ? table(['Workflow', 'Status', 'Progress', 'Input', 'Rejected actions', 'Started'], sessions.map(item => `<tr>
    <td><strong>${esc(item.title)}</strong></td><td>${pill(item.status)}</td><td>${item.step_index} / ${item.total}</td>
    <td>${esc(label(item.input_type))}</td><td>${item.rejected}</td><td>${date(item.started)}</td></tr>`)) : empty('No guidance sessions for this application yet.')}</section>`;
}

function activity({ activity }) {
  return `<section class="card">${cardHeader('Activity log', 'Source analysis, workflow changes, and walkthrough outcomes for this application.')}
    ${activity.length ? `<ul class="app-activity">${activity.map(item => `<li><span class="tile">${icon(item.icon)}</span>
      <div><strong>${esc(item.title)}</strong><p>${esc(item.detail)}</p></div><time datetime="${esc(item.created)}">${date(item.created)}</time></li>`).join('')}</ul>` :
      empty('There is no recorded activity for this application yet.')}</section>`;
}

const panels = { details, source, knowledge, workflows: workflowPanel, sessions, activity };
export function applicationWorkspace(info, tab) {
  const { app } = info;
  return `<a class="back-link" href="#applications">← All applications</a>
    <div class="page-heading app-heading"><div class="app-heading-title"><span class="tile">${icon('apps')}</span><div><h1>${esc(app.name)}</h1>
      <p>${esc(app.built_in ? location.origin + app.url : app.url)}</p></div></div><div class="actions">
      ${link('Open host', 'external', app.url)}${link('Chat about this app', 'chat', `#conversations/${encodeURIComponent(app.id)}`, 'primary')}
      <details class="action-menu"><summary class="btn outline">More actions</summary><div class="menu-panel">
        ${sourceActions(app)}<a href="${appUrl(app.id, 'activity')}">View activity</a>
      </div></details></div></div>
    <nav class="app-tabs" aria-label="${esc(app.name)} sections">${Object.entries(tabs).map(([id, [text, symbol]]) =>
      `<a href="${appUrl(app.id, id)}" ${id === tab ? 'aria-current="page"' : ''}>${icon(symbol)}${text}</a>`).join('')}</nav>
    <div class="panel-stack">${panels[tab](info)}</div>`;
}
