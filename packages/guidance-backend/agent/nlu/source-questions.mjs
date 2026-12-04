export const questionKey = text => text.trim().toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

export function sourceQuestions(routes, documented = []) {
  const used = new Set(documented.map(item => questionKey(item.question)));
  const questions = [];
  const add = (question, answer, screen) => {
    const key = questionKey(question);
    if (question.length > 120 || used.has(key)) return;
    used.add(key);
    questions.push({ question, answer, source: `Uploaded HTML · ${screen}` });
  };
  const controls = routes.flatMap(route => (route.controls ?? []).map(control => ({
    ...control, screen: route.title ?? route.route
  })));

  for (const route of routes) {
    const screen = route.title ?? route.route;
    const topics = new Map();
    for (const passage of route.passages ?? []) {
      const title = passage.heading || screen;
      if (!topics.has(title)) topics.set(title, passage.text);
    }
    for (const [topic, text] of topics) {
      add(`What does the page say about ${topic}?`, text, screen);
      if (questions.length >= 2) break;
    }
    if (questions.length >= 2) break;
  }

  for (const control of controls) {
    if (!['a', 'button'].includes(control.type) || /^(next|back|continue|submit|cancel|ok|button|link)$/i.test(control.label)) continue;
    if (!control.label || control.label.length > 100) continue;
    add(`Where can I find “${control.label}”?`, `Look for “${control.label}” on “${control.screen}”.`, control.screen);
    if (questions.length >= 4) break;
  }

  for (const route of routes) {
    const screen = route.title ?? route.route;
    const items = route.controls ?? [];
    const fields = [...new Set(items.filter(control => ['input', 'select', 'textarea'].includes(control.type))
      .map(control => control.label).filter(Boolean))].slice(0, 6);
    if (fields.length) add(`What fields are on “${screen}”?`, `The uploaded HTML shows these fields: ${fields.join(', ')}.`, screen);
    const labels = [...new Set(items.map(control => control.label).filter(Boolean))].slice(0, 6);
    if (labels.length > 1) add(`What can I find on “${screen}”?`, `The uploaded HTML shows: ${labels.join(', ')}.`, screen);
    if (questions.length >= 6) break;
  }
  return questions.slice(0, 6);
}
