import { createServer } from 'node:http';
import { createHash, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve, extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { diffSourceRoutes, extractApplication } from '../../code-analyzer/parser/source-map.mjs';
import { verifyWorkflow } from '../../code-analyzer/verifier/verify.mjs';
import { matchWorkflow } from '../agent/nlu/match.mjs';
import { answerQuestion } from '../agent/nlu/answer.mjs';
import { sourceQuestions } from '../agent/nlu/source-questions.mjs';
import { applyEvent } from '../agent/engine/session.mjs';
import { openStore } from '../db/store.mjs';
import { localVoiceEnabled, openLiveVoice, streamLiveVoice, transcribe } from './transcribe.mjs';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const db = openStore(process.env.LARA_DB ?? resolve(root, 'tmp/lara.sqlite'));
const time = () => new Date().toISOString();
const builtins = [
  { id: 'demo-shop', name: 'Demo Application', route: '/demo/', source: 'demos/demo-shop/index.html' },
  { id: 'demo-desk', name: 'Service Desk', route: '/desk/', source: 'demos/demo-shop/desk.html' }
];
const log = (app, title, detail, icon) => db.prepare('INSERT INTO activity(app_id, title, detail, icon, created) VALUES (?, ?, ?, ?, ?)').run(app, title, detail, icon, time());
const hash = source => createHash('sha256').update(source).digest('hex');

class RequestError extends Error {
  constructor(status, message, fields) { super(message); this.status = status; this.fields = fields; }
}

function transaction(operation) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = operation();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

function analyze(app, markup, initial = false) {
  let source;
  try {
    source = extractApplication(markup, { rejectDuplicateTargets: true });
  } catch (error) {
    throw new RequestError(422, error.message);
  }
  const now = time();
  const previous = latestRevision(app.id);
  const changes = diffSourceRoutes(previous ? JSON.parse(previous.route_map) : [], source.routes);
  const workflows = source.workflows.map(definition => ({ ...definition, verification: verifyWorkflow(definition, source.routes) }));
  const knowledge = source.hasKnowledge ? JSON.stringify(source.knowledge) : (latestRun(app.id)?.knowledge ?? JSON.stringify(source.knowledge));
  db.prepare("UPDATE analysis_runs SET state='superseded' WHERE app_id=? AND state='staged'").run(app.id);
  const revision = db.prepare(`INSERT INTO analysis_runs(app_id, source_hash, route_map, workflow_count, analyzed, knowledge, state, changes, staged_workflows)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(app.id, hash(markup), JSON.stringify(source.routes), workflows.length, now,
    knowledge, initial ? 'applied' : 'staged', JSON.stringify(changes), JSON.stringify(source.hasWorkflows ? workflows : null));
  if (initial) applyWorkflows(app.id, workflows, true);
  log(app.id, initial ? 'Application connected' : 'Source revision staged',
    initial ? app.name : `Revision ${revision.lastInsertRowid}`, initial ? 'apps' : 'scan');
  return { revision: revision.lastInsertRowid, routes: source.routes.length, workflows: workflows.length, changes };
}

function applyWorkflows(appId, workflows, initial = false) {
  const seen = new Set();
  const now = time();
  const update = db.prepare("INSERT INTO workflows VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET title=excluded.title, status=excluded.status, version=workflows.version+1, definition=excluded.definition, updated=excluded.updated WHERE workflows.definition<>excluded.definition OR workflows.status='archived'");
  for (const definition of workflows) {
    const status = initial && definition.seed === 'published' && definition.verification.valid ? 'published' : 'under-review';
    const id = `${appId}:${definition.id}`;
    seen.add(id);
    update.run(id, appId, definition.title, status, 1, JSON.stringify(definition), now);
  }
  const existing = db.prepare("SELECT id FROM workflows WHERE app_id=? AND status<>'archived'").all(appId);
  const archive = db.prepare("UPDATE workflows SET status='archived', updated=? WHERE id=?");
  for (const { id } of existing) {
    if (!seen.has(id)) archive.run(now, id);
  }
}

function applyRevision(appId, revisionId) {
  requireApp(appId);
  const run = latestRevision(appId);
  if (!run || run.state !== 'staged' || run.id !== revisionId) throw new RequestError(409, 'This revision is no longer staged. Refresh Source analysis to inspect the latest revision.');
  const previous = latestRun(appId);
  const changes = diffSourceRoutes(previous ? JSON.parse(previous.route_map) : [], JSON.parse(run.route_map));
  const workflows = JSON.parse(run.staged_workflows);
  if (workflows) applyWorkflows(appId, workflows);
  const review = db.prepare("UPDATE workflows SET status='under-review', updated=? WHERE id=? AND status IN ('approved','published')");
  const affected = new Set(changes.filter(item => item.change !== 'added')
    .map(item => item.target ? `${item.route}/${item.target}` : item.route));
  for (const workflow of workflows ?? []) {
    if (workflow.steps.some(step => affected.has(step.route) || affected.has(`${step.route}/${step.target}`))) {
      review.run(time(), `${appId}:${workflow.id}`);
    }
  }
  db.prepare("UPDATE analysis_runs SET state='applied' WHERE id=?").run(run.id);
  log(appId, 'Source revision applied', `Revision ${run.id}`, 'scan');
  return { revision: run.id };
}

for (const app of builtins) {
  const markup = readFileSync(resolve(root, app.source), 'utf8');
  transaction(() => {
    const exists = db.prepare('SELECT id FROM applications WHERE id = ?').get(app.id);
    if (!exists) db.prepare('INSERT INTO applications VALUES (?, ?, ?, ?, ?)').run(app.id, app.name, app.route, app.source, time());
    if (app.id === 'demo-shop') db.prepare("UPDATE applications SET name=? WHERE id=? AND name='Demo Shop'").run(app.name, app.id);
    const last = latestRevision(app.id);
    if (!last || last.source_hash !== hash(markup)) analyze(app, markup, !exists);
  });
}

const files = new Map(Object.entries({
  '/': 'packages/admin-portal/index.html',
  '/portal/style.css': 'packages/admin-portal/style.css',
  '/portal/portal.js': 'packages/admin-portal/portal.js',
  '/portal/workspace.js': 'packages/admin-portal/workspace.js',
  '/portal/lara-orbit.png': 'packages/admin-portal/lara-orbit.png',
  '/sdk/ui/icons.js': 'packages/web-sdk/src/ui/icons.js',
  '/sdk/ui/chat.js': 'packages/web-sdk/src/ui/chat.js',
  '/sdk/ui/chat.css': 'packages/web-sdk/src/ui/chat.css',
  '/demo/': 'demos/demo-shop/index.html',
  '/desk/': 'demos/demo-shop/desk.html',
  '/demo/host.js': 'demos/demo-shop/host.js',
  '/demo/style.css': 'demos/demo-shop/style.css',
  '/sdk/ui/wizard.js': 'packages/web-sdk/src/ui/wizard.js',
  '/sdk/ui/wizard.css': 'packages/web-sdk/src/ui/wizard.css',
  '/sdk/dom/context.js': 'packages/web-sdk/src/dom/context.js',
  '/sdk/voice/voice.js': 'packages/web-sdk/src/voice/voice.js',
  '/sdk/voice/live-audio.js': 'packages/web-sdk/src/voice/live-audio.js'
}));
const contentTypes = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.png': 'image/png'
};

function send(response, status, value) {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  response.end(JSON.stringify(value));
}

async function readBody(request, limit = 8192) {
  if (request.headers['content-type']?.split(';')[0] !== 'application/json') throw new RequestError(415, 'Send JSON input.');
  const chunks = [];
  let length = 0;
  for await (const chunk of request) {
    length += chunk.length;
    if (length > limit) throw new RequestError(413, 'Input is too large.');
    chunks.push(chunk);
  }
  try {
    const value = JSON.parse(Buffer.concat(chunks).toString());
    if (value && typeof value === 'object' && !Array.isArray(value)) return value;
  } catch {}
  throw new RequestError(400, 'The request body must be a JSON object.');
}

function dashboard() {
  const applications = appList();
  const workflows = db.prepare('SELECT w.*, a.name AS app_name FROM workflows w JOIN applications a ON a.id=w.app_id ORDER BY w.updated DESC, w.id').all()
    .map(({ definition, ...record }) => ({ ...record, ...JSON.parse(definition), id: record.id }));
  const sessions = db.prepare('SELECT s.id, s.status, s.input_type, s.started, s.ended, json_extract(s.snapshot, \'$.title\') AS title, a.name AS app_name FROM sessions s JOIN workflows w ON w.id=s.workflow_id JOIN applications a ON a.id=w.app_id ORDER BY s.started DESC LIMIT 100').all();
  const stats = db.prepare("SELECT COUNT(*) AS sessions, COUNT(CASE WHEN status='completed' THEN 1 END) AS completed, COUNT(CASE WHEN status IN ('completed','cancelled') THEN 1 END) AS finished FROM sessions").get();
  const activity = db.prepare('SELECT title, detail, icon, created FROM activity ORDER BY id DESC LIMIT 8').all();
  return { applications, workflows, sessions, stats, activity };
}

const applicationQuery = `SELECT a.id, a.name, a.base_url AS url, a.source IS NOT NULL AS built_in, a.created, c.checked AS sdk_checked,
  (SELECT MAX(analyzed) FROM analysis_runs WHERE app_id=a.id AND state='applied') AS analyzed,
  EXISTS(SELECT 1 FROM workflows WHERE app_id=a.id AND status='published') AS published
  FROM applications a LEFT JOIN sdk_checks c ON c.app_id=a.id`;

function setupView({ sdk_checked, published, ...app }) {
  let status = 'live';
  if (!sdk_checked) status = 'needs-sdk';
  else if (!app.analyzed) status = 'needs-analysis';
  else if (!published) status = 'needs-workflow';
  return { ...app, setup: { status, sdk_checked } };
}

function appList() {
  return db.prepare(`${applicationQuery} ORDER BY a.created, a.id`).all().map(setupView);
}

function latestRun(appId) {
  return db.prepare("SELECT * FROM analysis_runs WHERE app_id=? AND state='applied' ORDER BY id DESC LIMIT 1").get(appId);
}

function sourceKnowledge(run, routes) {
  const knowledge = run ? JSON.parse(run.knowledge) : {};
  return { ...knowledge, generatedQuestions: sourceQuestions(routes, knowledge.answers) };
}

function latestRevision(appId) {
  return db.prepare('SELECT * FROM analysis_runs WHERE app_id=? ORDER BY id DESC LIMIT 1').get(appId);
}

function requireApp(id) {
  const app = db.prepare(`${applicationQuery} WHERE a.id=?`).get(String(id ?? ''));
  if (!app) throw new RequestError(404, 'Application not found.');
  return setupView(app);
}

function httpUrl(value) {
  if (typeof value !== 'string') return null;
  try {
    const url = new URL(value.trim());
    if (['http:', 'https:'].includes(url.protocol) && !url.username && !url.password) return url;
  } catch {}
  return null;
}

const basePath = url => url.pathname.replace(/\/+$/, '');
const hostIdentity = url => url.origin + basePath(url);

function registerApplication(input, requestHost) {
  const name = typeof input.name === 'string' ? input.name.trim() : '';
  const rawUrl = typeof input.url === 'string' ? input.url.trim() : '';
  const url = httpUrl(rawUrl);
  const fields = {};
  if (!name || name.length > 80) fields.name = 'Enter an application name between 1 and 80 characters.';
  if (!url || !/^https?:\/\//i.test(rawUrl)) fields.url = 'Enter a valid HTTP or HTTPS URL without credentials.';
  if (Object.keys(fields).length) throw new RequestError(400, 'Check the highlighted fields.', fields);
  for (const existing of db.prepare('SELECT name, base_url FROM applications').all()) {
    if (existing.name.trim().toLowerCase() === name.toLowerCase()) fields.name = 'An application with this name is already registered.';
    const existingUrl = existing.base_url.startsWith('/') ? new URL(existing.base_url, `http://${requestHost}`) : httpUrl(existing.base_url);
    if (existingUrl && hostIdentity(existingUrl) === hostIdentity(url)) fields.url = 'An application with this base URL is already registered.';
  }
  if (Object.keys(fields).length) throw new RequestError(409, 'Check the highlighted fields.', fields);
  const id = randomUUID();
  db.prepare('INSERT INTO applications VALUES (?, ?, ?, NULL, ?)').run(id, name, url.href, time());
  log(id, 'Application registered', name, 'apps');
  return { id };
}

function deleteApplication(id) {
  const app = requireApp(id);
  if (app.built_in) throw new RequestError(409, 'Built-in demo applications cannot be deleted.');

  const workflows = 'SELECT id FROM workflows WHERE app_id=?';
  const conversations = 'SELECT id FROM conversations WHERE app_id=?';
  db.prepare(`DELETE FROM session_events WHERE session_id IN (SELECT id FROM sessions WHERE workflow_id IN (${workflows}))`).run(app.id);
  db.prepare(`DELETE FROM sessions WHERE workflow_id IN (${workflows})`).run(app.id);
  db.prepare(`DELETE FROM workflow_versions WHERE workflow_id IN (${workflows})`).run(app.id);
  db.prepare(`DELETE FROM messages WHERE conversation_id IN (${conversations})`).run(app.id);
  db.prepare('DELETE FROM conversations WHERE app_id=?').run(app.id);
  db.prepare('DELETE FROM workflows WHERE app_id=?').run(app.id);
  db.prepare('DELETE FROM analysis_runs WHERE app_id=?').run(app.id);
  db.prepare('DELETE FROM sdk_checks WHERE app_id=?').run(app.id);
  db.prepare('DELETE FROM activity WHERE app_id=?').run(app.id);
  db.prepare('DELETE FROM applications WHERE id=?').run(app.id);
  return { id: app.id };
}

function checkSdk(request, input) {
  const app = requireApp(input.app);
  const page = httpUrl(input.page);
  const expected = app.built_in ? new URL(app.url, `http://${request.headers.host}`) : httpUrl(app.url);
  const path = basePath(expected);
  if (!page || request.headers.origin !== page.origin || page.origin !== expected.origin
    || (basePath(page) !== path && !page.pathname.startsWith(`${path}/`))) {
    throw new RequestError(409, 'The widget must start on the registered application URL.');
  }
  const checked = time();
  db.prepare(`INSERT INTO sdk_checks (app_id, checked) VALUES (?, ?)
    ON CONFLICT(app_id) DO UPDATE SET checked=excluded.checked`).run(app.id, checked);
  return { checked };
}

function scopedWorkflows(id, publishedOnly = false) {
  return db.prepare(`SELECT * FROM workflows WHERE app_id=? ${publishedOnly ? "AND status='published'" : ''} ORDER BY updated DESC, id`).all(id)
    .map(({ definition, ...record }) => ({ ...record, ...JSON.parse(definition), id: record.id }));
}

function appDetails(app) {
  const last = latestRun(app.id);
  const sessions = db.prepare(`SELECT s.id, s.status, s.input_type, s.started, s.ended, s.step_index,
    json_extract(s.snapshot, '$.title') AS title, json_array_length(s.snapshot, '$.steps') AS total,
    (SELECT COUNT(*) FROM session_events WHERE session_id=s.id AND accepted=0) AS rejected
    FROM sessions s JOIN workflows w ON w.id=s.workflow_id WHERE w.app_id=? ORDER BY s.started DESC LIMIT 100`).all(app.id);
  const activity = db.prepare(`SELECT title, detail, icon, created FROM (
    SELECT title, detail, icon, created FROM activity WHERE app_id=? AND icon<>'check'
    UNION ALL SELECT CASE WHEN s.status='completed' THEN 'Guided session completed' ELSE 'Guided session ended' END,
      json_extract(s.snapshot, '$.title'), 'check', s.ended
    FROM sessions s JOIN workflows w ON w.id=s.workflow_id WHERE w.app_id=? AND s.ended IS NOT NULL
  ) ORDER BY created DESC LIMIT 30`).all(app.id, app.id);
  const runs = db.prepare('SELECT id, state, changes, source_hash, route_map, workflow_count, analyzed, knowledge FROM analysis_runs WHERE app_id=? ORDER BY id DESC LIMIT 20')
    .all(app.id).map(({ route_map, changes, knowledge, ...run }) => {
      const routes = JSON.parse(route_map);
      return { ...run, changes: JSON.parse(changes), route_count: routes.length,
        ...(run.state === 'staged' ? { generatedQuestions: sourceKnowledge({ knowledge }, routes).generatedQuestions } : {}) };
    });
  const versions = new Map();
  for (const { workflow_id, ...version } of db.prepare(`SELECT v.workflow_id, v.version, v.title, v.recorded,
    json_array_length(v.definition, '$.steps') AS step_count
    FROM workflow_versions v JOIN workflows w ON w.id=v.workflow_id WHERE w.app_id=? ORDER BY v.version DESC`).all(app.id)) {
    if (!versions.has(workflow_id)) versions.set(workflow_id, []);
    versions.get(workflow_id).push(version);
  }
  const workflows = scopedWorkflows(app.id).map(workflow => ({ ...workflow, versions: versions.get(workflow.id) ?? [] }));
  const routes = last ? JSON.parse(last.route_map) : [];
  return { app, workflows, sessions, activity, runs, applied: last?.analyzed ?? null,
    routes, knowledge: sourceKnowledge(last, routes) };
}

function threadMessages(app, thread) {
  const exists = db.prepare('SELECT id FROM conversations WHERE id=? AND app_id=?').get(thread, app);
  if (!exists) throw new RequestError(404, 'Conversation not found for this application.');
  return db.prepare(`SELECT m.id, m.role, m.content, m.source, m.created, w.title AS workflow_title
    FROM messages m LEFT JOIN workflows w ON w.id=m.workflow_id AND w.status='published'
    WHERE m.conversation_id=? ORDER BY m.id`).all(thread);
}

function chatIndex(app) {
  const last = latestRun(app.id);
  const knowledge = sourceKnowledge(last, last ? JSON.parse(last.route_map) : []);
  const documented = (knowledge.answers ?? []).map(item => item.question);
  const guides = scopedWorkflows(app.id, true).map(item => `How do I ${item.title.toLowerCase()}?`);
  const generated = knowledge.generatedQuestions.map(item => item.question);
  const suggestions = [documented[0], guides[0], ...generated.slice(0, 2),
    ...documented.slice(1), ...guides.slice(1), ...generated.slice(2)].filter(Boolean);
  return {
    suggestions: [...new Set(suggestions)].slice(0, 4),
    threads: db.prepare('SELECT id, title, updated FROM conversations WHERE app_id=? ORDER BY updated DESC, rowid DESC').all(app.id)
  };
}

function chatReply(input) {
  const app = requireApp(input.app);
  const question = typeof input.question === 'string' ? input.question.trim() : '';
  if (!question || question.length > 1200) throw new RequestError(400, 'Enter a question up to 1,200 characters.');
  const id = input.thread ? String(input.thread) : randomUUID();
  if (input.thread && !db.prepare('SELECT id FROM conversations WHERE app_id=? AND id=?').get(app.id, id)) {
    throw new RequestError(404, 'Conversation not found for this application.');
  }
  const published = scopedWorkflows(app.id, true);
  const reference = db.prepare(`SELECT workflow_id FROM messages WHERE conversation_id=? AND role='assistant' ORDER BY id DESC LIMIT 1`).get(id);
  const last = latestRun(app.id);
  const routes = last ? JSON.parse(last.route_map) : [];
  const answer = answerQuestion(question, { app, workflows: published,
    knowledge: sourceKnowledge(last, routes), routes,
    previousWorkflow: published.find(item => item.id === reference?.workflow_id) });
  const now = time();
  if (input.thread) db.prepare('UPDATE conversations SET updated=? WHERE id=?').run(now, id);
  else db.prepare('INSERT INTO conversations VALUES (?, ?, ?, ?, ?)').run(id, app.id, question.slice(0, 78), now, now);
  const insert = db.prepare('INSERT INTO messages(conversation_id, role, content, source, workflow_id, created) VALUES (?, ?, ?, ?, ?, ?)');
  insert.run(id, 'user', question, null, null, now);
  insert.run(id, 'assistant', answer.content, answer.source ?? null, answer.workflowId ?? null, now);
  return { thread: id, messages: threadMessages(app.id, id), ...chatIndex(app) };
}

function sessionView(id, snapshot, status, index) {
  return { id, status, index, total: snapshot.steps.length, title: snapshot.title, step: snapshot.steps[index] ?? null };
}

async function api(request, response, path) {
  const query = new URL(request.url, 'http://localhost').searchParams;
  if (request.method === 'GET' && path === '/api/voice/status') return send(response, 200, { local: localVoiceEnabled(), streaming: localVoiceEnabled() });
  if (request.method === 'POST' && path === '/api/voice/transcribe') return send(response, 200, await transcribe(request));
  if (request.method === 'POST' && path === '/api/voice/live') return send(response, 201, openLiveVoice(query.get('mode') === 'wake'));
  const live = path.match(/^\/api\/voice\/live\/([a-f0-9-]{36})(\/finish)?$/);
  if (request.method === 'POST' && live) return send(response, 200, await streamLiveVoice(request, live[1], Boolean(live[2])));
  if (request.method === 'GET' && path === '/api/applications') return send(response, 200, appList());
  if (request.method === 'GET' && path === '/api/application') return send(response, 200, appDetails(requireApp(query.get('app'))));
  if (request.method === 'GET' && path === '/api/chat') return send(response, 200, chatIndex(requireApp(query.get('app'))));
  if (request.method === 'GET' && path === '/api/chat/thread') {
    const app = requireApp(query.get('app'));
    return send(response, 200, threadMessages(app.id, query.get('thread')));
  }
  if (request.method === 'GET' && path === '/api/dashboard') return send(response, 200, dashboard());
  if (request.method === 'GET' && path === '/api/guides') {
    const app = new URL(request.url, 'http://localhost').searchParams.get('app');
    const guides = db.prepare("SELECT title FROM workflows WHERE app_id=? AND status='published' ORDER BY title").all(app);
    return send(response, 200, guides.map(guide => guide.title));
  }
  if (request.method !== 'POST') throw new RequestError(404, 'Endpoint not found.');
  const input = await readBody(request, path === '/api/analyze' ? 2 * 1024 * 1024 : undefined);
  if (path === '/api/chat') return send(response, 200, transaction(() => chatReply(input)));
  if (path === '/api/applications') {
    return send(response, 201, transaction(() => registerApplication(input, request.headers.host)));
  }
  if (path === '/api/applications/delete') {
    return send(response, 200, transaction(() => deleteApplication(input.id)));
  }
  if (path === '/api/sdk/check') return send(response, 200, checkSdk(request, input));
  if (path === '/api/analyze') {
    const app = db.prepare('SELECT id, name, source FROM applications WHERE id=?').get(String(input.id ?? ''));
    if (!app) throw new RequestError(404, 'Application not found.');
    const markup = input.source === undefined && app.source ? readFileSync(resolve(root, app.source), 'utf8') : input.source;
    if (typeof markup !== 'string' || !markup.trim() || markup.includes('\0') || Buffer.byteLength(markup) > 1024 * 1024) {
      throw new RequestError(400, 'Choose a non-empty UTF-8 annotated HTML file up to 1 MB.');
    }
    return send(response, 200, transaction(() => analyze(app, markup)));
  }
  if (path === '/api/analyze/apply') {
    return send(response, 200, transaction(() => applyRevision(input.app, input.revision)));
  }
  if (path === '/api/workflows/status') {
    const workflow = db.prepare('SELECT * FROM workflows WHERE id=?').get(String(input.id ?? ''));
    if (!workflow) throw new RequestError(404, 'Workflow not found.');
    const allowed = { 'under-review': ['approved'], approved: ['published', 'under-review'], published: ['under-review'] };
    if (!allowed[workflow.status]?.includes(input.status)) throw new RequestError(409, 'This workflow status change is unavailable.');
    if (input.status !== 'under-review' && !JSON.parse(workflow.definition).verification.valid) {
      throw new RequestError(409, 'Resolve source verification issues before approving this workflow.');
    }
    transaction(() => {
      db.prepare('UPDATE workflows SET status=?, updated=? WHERE id=?').run(input.status, time(), workflow.id);
      log(workflow.app_id, input.status === 'under-review' ? 'Workflow returned to review' : `Workflow ${input.status}`, workflow.title, 'workflow');
    });
    return send(response, 200, { status: input.status });
  }
  if (path === '/api/sessions') {
    const query = typeof input.query === 'string' ? input.query.trim() : '';
    if (!query || query.length > 240) throw new RequestError(400, 'Enter a task up to 240 characters.');
    const definitions = db.prepare("SELECT id, definition FROM workflows WHERE app_id=? AND status='published'").all(String(input.app ?? ''))
      .map(row => ({ ...JSON.parse(row.definition), id: row.id }));
    const snapshot = matchWorkflow(query, definitions);
    if (!snapshot) throw new RequestError(404, 'I couldn’t match that to a published guide. Try a suggested task.');
    const id = randomUUID();
    const inputType = input.type === 'voice' ? 'voice' : 'text';
    db.prepare("INSERT INTO sessions VALUES (?, ?, 'active', 0, ?, ?, ?, NULL)").run(id, snapshot.id, JSON.stringify(snapshot), inputType, time());
    return send(response, 201, sessionView(id, snapshot, 'active', 0));
  }
  const eventPath = path.match(/^\/api\/sessions\/([a-f0-9-]{36})\/events$/);
  if (eventPath) {
    const result = transaction(() => {
      const session = db.prepare('SELECT * FROM sessions WHERE id=?').get(eventPath[1]);
      if (!session) throw new RequestError(404, 'Session not found.');
      const snapshot = JSON.parse(session.snapshot);
      const transition = input.index === session.step_index
        ? applyEvent({ status: session.status, index: session.step_index, steps: snapshot.steps }, input)
        : { accepted: false, message: 'The guide has already moved to another step.' };
      db.prepare('INSERT INTO session_events(session_id, action, accepted, occurred) VALUES (?, ?, ?, ?)')
        .run(session.id, String(input.action ?? '').slice(0, 24), Number(transition.accepted), time());
      if (!transition.accepted) return { ...sessionView(session.id, snapshot, session.status, session.step_index), ...transition };
      const ended = ['completed', 'cancelled'].includes(transition.status);
      db.prepare('UPDATE sessions SET status=?, step_index=?, ended=? WHERE id=?')
        .run(transition.status, transition.index, ended ? time() : null, session.id);
      return { ...sessionView(session.id, snapshot, transition.status, transition.index), accepted: true };
    });
    return send(response, 200, result);
  }
  throw new RequestError(404, 'Endpoint not found.');
}

const port = Number(process.env.PORT ?? 4173);
const server = createServer(async (request, response) => {
  try {
    const authority = request.headers.host ?? '';
    if (!/^(127\.0\.0\.1|localhost)(:\d+)?$/.test(authority)) {
      throw new RequestError(403, 'The workspace is available on loopback only.');
    }
    const path = new URL(request.url, 'http://localhost').pathname;
    if (request.method === 'POST' && request.headers['sec-fetch-site'] && !['same-origin', 'none'].includes(request.headers['sec-fetch-site'])) {
      throw new RequestError(403, 'Cross-origin requests are disabled in this local preview.');
    }
    if (path.startsWith('/api/')) return await api(request, response, path);
    if (path === '/demo' || path === '/desk') {
      response.writeHead(302, { Location: `${path}/` });
      return response.end();
    }
    const file = files.get(path);
    if (!file || request.method !== 'GET') throw new RequestError(404, 'Page not found.');
    response.writeHead(200, { 'Content-Type': contentTypes[extname(file)], 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-store' });
    response.end(readFileSync(resolve(root, file)));
  } catch (error) {
    if (!(error instanceof RequestError)) console.error(error);
    if (response.headersSent || response.destroyed) return response.end();
    send(response, error.status ?? 500, {
      error: error.status ? error.message : 'The server could not complete this request.', fields: error.fields
    });
  }
});
server.listen(port, '127.0.0.1', () => console.log(`LARA workspace • http://127.0.0.1:${server.address().port}/`));
