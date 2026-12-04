import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';

test('source review, app-scoped retrieval and validated session progression', { timeout: 15000 }, async test => {
  const server = spawn(process.execPath, [fileURLToPath(new URL('./server.mjs', import.meta.url))], {
    env: { ...process.env, PORT: '0', LARA_DB: ':memory:' },
    stdio: ['ignore', 'pipe', 'inherit']
  });
  test.after(() => server.kill());
  const base = await Promise.race([
    (async () => {
      let output = '';
      for await (const chunk of server.stdout) {
        output += chunk;
        const url = output.match(/http:\/\/127\.0\.0\.1:\d+/)?.[0];
        if (url) return url;
      }
      throw new Error('The backend did not report a preview URL.');
    })(),
    once(server, 'exit').then(([code]) => { throw new Error(`Backend exited with code ${code}.`); })
  ]);

  async function api(path, body, expected = 200, headers = {}) {
    const options = body ? { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) } : {};
    const response = await fetch(base + path, options);
    assert.equal(response.status, expected, path);
    return response.json();
  }

  for (const path of ['/', '/demo/', '/desk/', '/portal/lara-orbit.png', '/sdk/ui/chat.js', '/sdk/ui/wizard.js', '/sdk/dom/context.js', '/sdk/voice/voice.js']) {
    assert.equal((await fetch(base + path)).status, 200, path);
  }
  const overview = await api('/api/dashboard');
  assert.equal(overview.applications.length, 2);
  assert.ok(overview.workflows.every(workflow => workflow.verification.valid));
  async function analyze(id, markup) {
    const revision = await api('/api/analyze', { id, source: markup });
    await api('/api/analyze/apply', { app: id, revision: revision.revision });
    return revision;
  }
  const demoAnalysis = await analyze('demo-shop');
  assert.equal(demoAnalysis.routes, 4);
  assert.equal(demoAnalysis.workflows, 3);
  const invalid = await api('/api/applications', { name: ' ', url: 'file:///tmp/test' }, 400);
  assert.deepEqual(Object.keys(invalid.fields), ['name', 'url']);
  const customApp = await api('/api/applications', { name: 'Sample host', url: 'https://example.test/app/' }, 201);
  const duplicate = await api('/api/applications', { name: ' sample HOST ', url: 'https://EXAMPLE.test/app#home' }, 409);
  assert.deepEqual(Object.keys(duplicate.fields), ['name']);
  const sameHost = await api('/api/applications', { name: 'Second sample host', url: 'https://example.test/app/' }, 201);
  assert.notEqual(sameHost.id, customApp.id);
  const registrations = (await api('/api/applications')).filter(app => app.url === 'https://example.test/app/');
  assert.deepEqual(registrations.map(app => app.id).sort(), [sameHost.id, customApp.id].sort());
  await api('/api/applications/delete', { id: sameHost.id });
  const setup = async () => (await api(`/api/application?app=${customApp.id}`)).app.setup;
  assert.deepEqual(await setup(), { status: 'needs-sdk', sdk_checked: null });
  await api('/api/sdk/check', { app: customApp.id, page: 'https://example.test/application' }, 409, { Origin: 'https://example.test' });
  await api('/api/sdk/check', { app: customApp.id, page: 'https://example.test/app/' }, 409, { Origin: 'https://different.test' });
  assert.equal((await setup()).status, 'needs-sdk');
  const { checked } = await api('/api/sdk/check', { app: customApp.id, page: 'https://example.test/app/screen' }, 200, { Origin: 'https://example.test' });
  assert.deepEqual(await setup(), { status: 'needs-analysis', sdk_checked: checked });
  const ordinary = await api('/api/analyze', { id: customApp.id,
    source: '<html><title>Delivery</title><h2>Delivery times</h2><p>Orders usually arrive within three working days.</p><label for="lookup">Order number</label><input id="lookup"><button>Find order</button></html>' });
  assert.equal(ordinary.workflows, 0);
  const stagedQuestions = (await api(`/api/application?app=${customApp.id}`)).runs[0].generatedQuestions;
  assert.ok(stagedQuestions.length >= 3);
  assert.deepEqual((await api(`/api/chat?app=${customApp.id}`)).suggestions, []);
  await api('/api/analyze/apply', { app: customApp.id, revision: ordinary.revision });
  const ordinaryDetails = await api(`/api/application?app=${customApp.id}`);
  assert.deepEqual(ordinaryDetails.knowledge.generatedQuestions, stagedQuestions);
  assert.deepEqual((await api(`/api/chat?app=${customApp.id}`)).suggestions, stagedQuestions.map(item => item.question));
  for (const item of stagedQuestions) {
    const reply = await api('/api/chat', { app: customApp.id, question: item.question });
    assert.equal(reply.messages.at(-1).content, item.answer);
    assert.match(reply.messages.at(-1).source, /^Uploaded HTML/);
  }
  assert.equal(ordinaryDetails.routes[0].title, 'Delivery');
  assert.deepEqual(ordinaryDetails.routes[0].controls.map(control => control.label), ['Order number', 'Find order']);
  const fromText = await api('/api/chat', { app: customApp.id, question: 'What are delivery times?' });
  assert.equal(fromText.messages.at(-1).content, 'Orders usually arrive within three working days.');
  const fromControl = await api('/api/chat', { app: customApp.id, question: 'How do I find my order?' });
  assert.match(fromControl.messages.at(-1).content, /^Select “Find order”/);
  const unknown = await api('/api/chat', { app: customApp.id, question: 'Can I pay in cash?' });
  assert.match(unknown.messages.at(-1).content, /couldn’t find an answer/);
  const definition = { id: 'send-message', title: 'Send message', aliases: [], seed: 'published',
    steps: [{ route: 'home', target: 'send', action: 'success', instruction: 'Send the message.' }] };
  const source = (workflows, targets) => `<section data-route="home"><h2>Tracking updates</h2><p>Tracking updates appear after dispatch.</p>${targets}</section>
    <script id="lara-workflows" type="application/json">${JSON.stringify(workflows)}</script>`;
  const sendButton = '<button data-lara="send">Send</button>';
  const malformed = await api('/api/analyze', { id: customApp.id, source: source([definition], sendButton).replace('"steps":', '"steps":,') }, 422);
  assert.match(malformed.error, /Invalid JSON.*trailing commas/);
  const duplicateTarget = await api('/api/analyze', { id: customApp.id, source: source([definition], sendButton.repeat(2)) }, 422);
  assert.match(duplicateTarget.error, /Duplicate target ID "send".*unique data-lara/);
  assert.equal((await api(`/api/application?app=${customApp.id}`)).runs.length, 1);
  await analyze(customApp.id, source([definition], '<button data-lara="wrong">Wrong</button>'));
  const customId = `${customApp.id}:send-message`;
  await api('/api/workflows/status', { id: customId, status: 'approved' }, 409);
  await analyze(customApp.id, source([definition], sendButton));
  const annotatedAnswer = await api('/api/chat', { app: customApp.id, question: 'When are tracking updates?' });
  assert.equal(annotatedAnswer.messages.at(-1).content, 'Tracking updates appear after dispatch.');
  const revisedPrompts = (await api(`/api/chat?app=${customApp.id}`)).suggestions;
  assert.ok(revisedPrompts.includes('What does the page say about Tracking updates?'));
  assert.ok(!revisedPrompts.includes(stagedQuestions[0].question));
  assert.equal((await setup()).status, 'needs-workflow');
  assert.deepEqual(await api(`/api/guides?app=${customApp.id}`), []);
  await api('/api/workflows/status', { id: customId, status: 'approved' });
  await api('/api/workflows/status', { id: customId, status: 'published' });
  assert.deepEqual(await api(`/api/guides?app=${customApp.id}`), ['Send message']);
  assert.deepEqual(await setup(), { status: 'live', sdk_checked: checked });
  assert.deepEqual((await api('/api/applications')).find(item => item.id === customApp.id).setup, { status: 'live', sdk_checked: checked });
  const staged = await api('/api/analyze', { id: customApp.id, source: source([{ ...definition, id: 'other-message' }],
    '<button data-lara="send">Send later</button><button data-lara="extra">Extra</button>') + '<section data-route="help"><h1>Help</h1></section>' });
  assert.deepEqual(staged.changes.map(item => [item.change, item.kind]), [['changed', 'target'], ['added', 'target'], ['added', 'route']]);
  assert.deepEqual(await api(`/api/guides?app=${customApp.id}`), ['Send message']);
  assert.equal((await api(`/api/application?app=${customApp.id}`)).runs[0].state, 'staged');
  assert.equal((await setup()).status, 'live');
  await api('/api/analyze/apply', { app: customApp.id, revision: staged.revision });
  assert.deepEqual(await api(`/api/guides?app=${customApp.id}`), []);
  assert.equal((await setup()).status, 'needs-workflow');
  const customKnowledge = JSON.stringify({ description: 'Sample messaging tool.',
    answers: [{ question: 'Where can I check delivery?', answer: 'Open the Delivery screen.', aliases: ['check delivery'] }] });
  const annotatedSource = source([definition], sendButton) +
    `<script id="lara-knowledge" type="application/json">${customKnowledge}</script>`;
  const restored = await analyze(customApp.id, annotatedSource);
  assert.ok(restored.changes.some(item => item.change === 'removed' && item.route === 'help'));
  assert.ok(restored.changes.some(item => item.change === 'removed' && item.target === 'extra'));
  const customChat = await api('/api/chat', { app: customApp.id, question: 'Where can I check delivery?' });
  assert.equal(customChat.messages[1].content, 'Open the Delivery screen.');
  const customDetails = await api(`/api/application?app=${customApp.id}`);
  assert.equal(customDetails.knowledge.description, 'Sample messaging tool.');
  const versioned = customDetails.workflows.find(workflow => workflow.id === customId);
  assert.deepEqual(versioned.versions.map(item => item.version), [3, 2, 1]);
  assert.ok(versioned.versions.every(item => item.title === definition.title && item.step_count === 1));
  assert.deepEqual(await api('/api/guides?app=demo-desk'), ['Create a new customer']);
  const track = { app: 'demo-shop', query: 'Where is my order?' };
  const id = 'demo-shop:track-order';
  await api('/api/sessions', track, 404);
  await api('/api/sessions', { app: 'demo-desk', query: 'create an account' }, 404);
  await api('/api/workflows/status', { id, status: 'published' }, 409);
  await api('/api/workflows/status', { id, status: 'approved' });
  await api('/api/workflows/status', { id, status: 'published' });
  const session = await api('/api/sessions', track, 201);
  const event = body => api(`/api/sessions/${session.id}/events`, body);
  assert.equal((await event({ index: 0, action: 'click', route: 'home', target: 'signup' })).accepted, false);
  assert.equal((await event({ index: 0, action: 'pause' })).status, 'paused');
  const first = { index: 0, action: 'click', route: 'home', target: 'orders' };
  assert.equal((await event(first)).accepted, false);
  assert.equal((await event({ index: 0, action: 'resume' })).status, 'active');
  assert.equal((await event(first)).index, 1);
  assert.equal((await event(first)).accepted, false);
  assert.equal((await event({ index: 1, action: 'valid', route: 'orders', target: 'order-code' })).index, 2);
  assert.equal((await event({ index: 2, action: 'click', route: 'orders', target: 'lookup-order' })).accepted, false);
  assert.equal((await event({ index: 2, action: 'success', route: 'orders', target: 'lookup-order' })).status, 'completed');
  assert.equal((await event({ index: 3, action: 'cancel' })).accepted, false);
  const updated = await api('/api/dashboard');
  assert.equal(updated.stats.completed, 1);
  assert.equal(updated.sessions[0].status, 'completed');

  const shop = await api('/api/application?app=demo-shop');
  const desk = await api('/api/application?app=demo-desk');
  assert.equal(shop.app.name, 'Demo Application');
  assert.ok(shop.routes.some(route => route.controls.some(control => control.id === 'signup')));
  assert.ok(shop.activity.some(event => event.title === 'Guided session completed'));
  assert.deepEqual(desk.sessions, []);
  assert.ok(desk.workflows.every(workflow => workflow.app_id === desk.app.id));
  assert.ok(!desk.activity.some(event => event.detail === 'Track an order'));
  const firstChat = await api('/api/chat', { app: 'demo-shop', question: 'What products are available?' });
  assert.match(firstChat.messages[1].content, /Studio Headphones/);
  assert.equal(firstChat.messages[1].source, 'What products are available?');
  const sameChat = await api('/api/chat', { app: 'demo-shop', thread: firstChat.thread, question: 'How do I create an account?' });
  assert.equal(sameChat.messages.at(-1).workflow_title, 'Create an account');
  const followup = await api('/api/chat', { app: 'demo-shop', thread: firstChat.thread, question: 'What about the email?' });
  assert.match(followup.messages.at(-1).content, /Step 3/);
  assert.deepEqual(await api(`/api/chat/thread?app=demo-shop&thread=${firstChat.thread}`), followup.messages);
  await api(`/api/chat/thread?app=demo-desk&thread=${firstChat.thread}`, undefined, 404);
  await api('/api/chat', { app: 'demo-desk', thread: firstChat.thread, question: 'Where are the customers?' }, 404);
  assert.deepEqual((await api('/api/chat?app=demo-desk')).threads, []);
  const deskChat = await api('/api/chat', { app: 'demo-desk', question: 'What products are available?' });
  assert.doesNotMatch(deskChat.messages[1].content, /Headphones|Mini Speaker/);

  await api('/api/workflows/status', { id: customId, status: 'approved' });
  await api('/api/workflows/status', { id: customId, status: 'published' });
  const customSession = await api('/api/sessions', { app: customApp.id, query: 'Send message' }, 201);
  const customEvent = { index: 0, action: 'pause' };
  await api(`/api/sessions/${customSession.id}/events`, customEvent);
  await api('/api/applications/delete', { id: 'demo-shop' }, 409);
  assert.deepEqual(await api('/api/applications/delete', { id: customApp.id }), customApp);
  await api('/api/applications/delete', { id: customApp.id }, 404);
  await api(`/api/application?app=${customApp.id}`, undefined, 404);
  await api(`/api/chat/thread?app=${customApp.id}&thread=${customChat.thread}`, undefined, 404);
  await api(`/api/sessions/${customSession.id}/events`, customEvent, 404);
  assert.deepEqual((await api('/api/applications')).map(app => app.id).sort(), ['demo-desk', 'demo-shop']);
  assert.deepEqual(await api(`/api/chat/thread?app=demo-shop&thread=${firstChat.thread}`), followup.messages);
  await api('/api/applications', { name: 'Sample host', url: 'https://example.test/app/' }, 201);
});
