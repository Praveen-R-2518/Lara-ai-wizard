const stableId = /^[a-z][a-z0-9-]{0,63}$/;
const idRepair = 'Use 1–64 lowercase letters, digits, or hyphens, starting with a letter.';
const tags = /<(\/?)([a-z][\w:-]*)\b((?:"[^"]*"|'[^']*'|[^"'<>])*)>/gi;

function attributes(markup) {
  return Object.fromEntries([...markup.matchAll(/([^\s=/'"<>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>]+)))?/g)]
    .map(([, name, double, single, bare]) => [name.toLowerCase(), double ?? single ?? bare ?? '']));
}

function readAnnotation(scripts, id, required) {
  const matches = scripts.filter(item => item.attrs.id === id);
  if (matches.length > 1) throw new Error(`Duplicate "${id}" script. Keep a single annotation script with this ID.`);
  if (!matches.length && !required) return null;
  if (matches[0]?.attrs.type !== 'application/json') {
    throw new Error(`Use a <script id="${id}" type="application/json"> element with a closing </script> tag.`);
  }
  try { return JSON.parse(matches[0].content); }
  catch { throw new Error(`Invalid JSON in "${id}". Use double quotes around keys and strings, and remove trailing commas.`); }
}

function extractKnowledge(scripts) {
  const words = (value, size) => typeof value === 'string' && Boolean(value.trim()) && value.length <= size;
  if (!scripts.some(item => item.attrs.id === 'lara-knowledge')) return { description: '', answers: [] };
  const knowledge = readAnnotation(scripts, 'lara-knowledge');
  if (!knowledge || (knowledge.description !== undefined && !words(knowledge.description, 500))
      || !Array.isArray(knowledge.answers) || knowledge.answers.length > 50
      || !knowledge.answers.every(item => item && words(item.question, 120) && words(item.answer, 700)
        && Array.isArray(item.aliases) && item.aliases.length <= 15 && item.aliases.every(alias => words(alias, 120)))) {
    throw new Error('Invalid "lara-knowledge" annotation. Provide an object with an answers array. Each entry needs a question, an answer, and aliases (use [] when there are none).');
  }
  return {
    description: knowledge.description ?? '',
    answers: knowledge.answers.map(({ question, answer, aliases }) => ({ question, answer, aliases }))
  };
}

function screenText(markup) {
  const passages = [];
  let heading = '';
  for (const [, tag, raw, inner] of markup.matchAll(/<(h[1-6]|p|li)\b([^>]*)>([\s\S]*?)<\/\1\s*>/gi)) {
    const attrs = attributes(raw);
    if ('hidden' in attrs || attrs['aria-hidden'] === 'true') continue;
    const text = inner.replace(/<[^>]*>/g, ' ').replace(/&nbsp;|&#160;/gi, ' ')
      .replace(/&amp;/gi, '&').replace(/\s+/g, ' ').trim();
    if (/^h/i.test(tag)) {
      heading = text.slice(0, 120);
    } else if (text.length >= 12) {
      passages.push({ heading, text: text.slice(0, 400) });
      if (passages.length === 40) break;
    }
  }
  return passages;
}

function extractRoutes(markup, rejectDuplicateTargets) {
  const routes = new Map();
  const sections = [];
  let active;
  let start;
  for (const match of markup.matchAll(tags)) {
    const [tag, closing, name, raw] = match;
    const type = name.toLowerCase();
    if (closing) {
      if (type === 'section' && sections.pop()) {
        active.passages = screenText(markup.slice(start, match.index));
        active = undefined;
      }
      continue;
    }
    const attrs = attributes(raw);
    if (Object.hasOwn(attrs, 'data-route')) {
      const route = attrs['data-route'];
      if (type !== 'section') throw new Error('Move data-route onto the opening <section> for the screen.');
      if (!stableId.test(route)) throw new Error(`Invalid route ID "${route}". ${idRepair}`);
      if (routes.has(route)) throw new Error(`Duplicate route ID "${route}". Rename one data-route and update its workflow step references.`);
      if (active) throw new Error(`Route "${route}" is nested inside "${active.route}". Move it into a separate section.`);
      active = { route, title: route, targets: [], controls: [] };
      start = match.index + tag.length;
      routes.set(route, active);
    }
    if (type === 'section') sections.push(Object.hasOwn(attrs, 'data-route'));
    if (!active) continue;
    const text = markup.slice(match.index + tag.length).match(/^\s*([^<]*)/)?.[1].trim();
    if (type === 'h1' && text && active.title === active.route) active.title = text;
    if (!Object.hasOwn(attrs, 'data-lara')) continue;
    const id = attrs['data-lara'];
    if (!stableId.test(id)) throw new Error(`Invalid target ID "${id}" in route "${active.route}". ${idRepair}`);
    if (rejectDuplicateTargets && active.targets.includes(id)) {
      throw new Error(`Duplicate target ID "${id}" in route "${active.route}". Give each control in this route a unique data-lara value and update its workflow step references.`);
    }
    const constraints = Object.fromEntries(['type', 'required', 'minlength', 'maxlength', 'pattern', 'min', 'max']
      .filter(key => Object.hasOwn(attrs, key)).map(key => [key, key === 'required' ? true : attrs[key]]));
    active.targets.push(id);
    active.controls.push({ id, type, label: (attrs['aria-label'] || text || id.replaceAll('-', ' ')).slice(0, 100),
      destination: attrs.href?.startsWith('#') ? attrs.href.slice(1) : (attrs.href ?? null), constraints });
  }
  if (active) throw new Error(`Route "${active.route}" is missing its closing </section>. Close the route section before the next screen.`);
  if (!routes.size) throw new Error('No annotated routes found. Add a section such as <section data-route="home">…</section>.');
  return [...routes.values()];
}

function inferPage(markup) {
  const title = markup.match(/<title\b[^>]*>([^<]+)<\/title>/i)?.[1]?.trim()
    || markup.match(/<h1\b[^>]*>([^<]+)<\/h1>/i)?.[1]?.trim() || 'Uploaded page';
  const labels = new Map([...markup.matchAll(/<label\b([^>]*)>\s*([^<]+)/gi)]
    .map(([, raw, text]) => [attributes(raw).for, text.trim()]));
  const route = { route: 'uploaded-page', title: title.slice(0, 100), targets: [], controls: [], passages: screenText(markup) };
  const used = new Set();
  for (const match of markup.matchAll(tags)) {
    const [tag, closing, name, raw] = match;
    const type = name.toLowerCase();
    if (closing || !['a', 'button', 'input', 'select', 'textarea'].includes(type)) continue;
    const attrs = attributes(raw);
    if (Object.hasOwn(attrs, 'hidden') || attrs.type?.toLowerCase() === 'hidden' || (type === 'a' && !attrs.href)) continue;
    const text = markup.slice(match.index + tag.length).match(/^\s*([^<]*)/)?.[1].trim();
    const label = attrs['aria-label'] || (attrs.id && labels.get(attrs.id)) || text || attrs.placeholder || attrs.name || type;
    const base = (attrs.id || attrs.name || label).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^[^a-z]+|-+$/g, '').slice(0, 55) || type;
    let id = base;
    for (let count = 2; used.has(id); count++) id = `${base}-${count}`;
    used.add(id);
    route.targets.push(id);
    route.controls.push({ id, label: label.slice(0, 100), type, destination: attrs.href ?? null });
  }
  return [route];
}

export function extractApplication(source, { rejectDuplicateTargets = false } = {}) {
  const scripts = [];
  const markup = source.replace(/<!--[\s\S]*?-->|<(script|style)\b((?:"[^"]*"|'[^']*'|[^"'<>])*)>([\s\S]*?)<\/\1\s*>/gi,
    (_, tag, raw, content) => {
      if (tag?.toLowerCase() === 'script') scripts.push({ attrs: attributes(raw), content });
      return '';
    });
  const hasWorkflows = scripts.some(item => item.attrs.id === 'lara-workflows');
  const workflows = hasWorkflows ? readAnnotation(scripts, 'lara-workflows', true) : [];
  if (!Array.isArray(workflows) || (hasWorkflows && !workflows.length) || workflows.length > 50) {
    throw new Error('Annotate between 1 and 50 workflows.');
  }
  const ids = new Set();
  for (const [index, item] of workflows.entries()) {
    if (typeof item?.id !== 'string' || !stableId.test(item.id)) throw new Error(`Workflow ${index + 1} has an invalid ID. ${idRepair}`);
    if (ids.has(item.id)) throw new Error(`Duplicate workflow ID "${item.id}". Rename one id in "lara-workflows".`);
    if (typeof item.title !== 'string' || !item.title.trim() || item.title.length > 90
      || !Array.isArray(item.aliases) || item.aliases.length > 25
      || !item.aliases.every(alias => typeof alias === 'string' && alias.length <= 90)
      || !Array.isArray(item.steps) || !item.steps.length || item.steps.length > 20) {
      throw new Error(`Invalid workflow "${item.id}". Provide a title, aliases (use [] if empty), and 1–20 steps.`);
    }
    for (const [stepIndex, step] of item.steps.entries()) {
      if (!step || typeof step.route !== 'string' || !stableId.test(step.route)
        || typeof step.target !== 'string' || !stableId.test(step.target) || !['click', 'valid', 'success'].includes(step.action)
        || typeof step.instruction !== 'string' || !step.instruction.trim() || step.instruction.length > 250) {
        throw new Error(`Workflow "${item.id}", step ${stepIndex + 1} is invalid. Provide route and target IDs, an action of click, valid, or success, and a short instruction.`);
      }
    }
    ids.add(item.id);
  }
  return {
    workflows: workflows.map(({ id, title, aliases, seed, steps }) => ({
      id, title: title.trim(), aliases, seed,
      steps: steps.map(({ route, target, action, instruction }) => ({ route, target, action, instruction }))
    })),
    hasWorkflows,
    hasKnowledge: scripts.some(item => item.attrs.id === 'lara-knowledge'),
    routes: hasWorkflows || /\sdata-route\s*=/i.test(markup)
      ? extractRoutes(markup, rejectDuplicateTargets)
      : inferPage(markup.replace(/<template\b[^>]*>[\s\S]*?<\/template\s*>/gi, '')),
    knowledge: extractKnowledge(scripts)
  };
}

export function diffSourceRoutes(previousRoutes, nextRoutes) {
  const index = routes => {
    const entries = new Map();
    for (const route of routes) {
      entries.set(route.route, { kind: 'route', route: route.route, title: route.title ?? route.route, passages: route.passages ?? [] });
      for (const target of route.controls ?? route.targets.map(id => ({ id }))) {
        entries.set(`${route.route}/${target.id}`, {
          kind: 'target', route: route.route, target: target.id, label: target.label ?? target.id,
          type: target.type ?? '', destination: target.destination ?? null, constraints: target.constraints ?? {}
        });
      }
    }
    return entries;
  };
  const before = index(previousRoutes);
  const after = index(nextRoutes);
  const changes = [];
  for (const [id, item] of after) {
    const old = before.get(id);
    if (!old) changes.push({ ...item, change: 'added' });
    else {
      const fields = Object.keys(item).filter(field => JSON.stringify(item[field]) !== JSON.stringify(old[field]));
      if (fields.length) changes.push({ ...item, change: 'changed', fields });
    }
  }
  for (const [id, item] of before) if (!after.has(id)) changes.push({ ...item, change: 'removed' });
  return changes;
}
