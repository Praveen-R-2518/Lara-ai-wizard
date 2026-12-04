import { matchWorkflow } from './match.mjs';
import { questionKey } from './source-questions.mjs';

const greeting = /^(hi|hey|hello|good morning|good afternoon)( lara)?[.! ]*$/i;
const describe = /\b(what (can|does) (i|this|the app)|what is this app|how does (this|the) app work|tell me about (this|the) app|available (pages|features))\b/i;
const followup = /^(and\b|what about\b|how about\b)|\b(next|first|last|step \d+)\b/i;

export function answerQuestion(question, { app, workflows, knowledge, routes, previousWorkflow }) {
  const intro = knowledge.description || (routes.length
    ? `The analyzed screens in ${app.name} are ${routes.map(route => route.title ?? route.route).join(', ')}.`
    : `I can help with ${app.name} once its annotated source is imported in the application workspace.`);

  if (greeting.test(question)) return { content: `Hi! Ask me about ${app.name}, or try one of the suggested questions.` };

  const key = questionKey(question);
  const generated = (knowledge.generatedQuestions ?? []).find(item => questionKey(item.question) === key);
  if (generated) return { content: generated.answer, source: generated.source };

  const articles = (knowledge.answers ?? []).map(item => ({ ...item, title: item.question }));
  const guide = matchWorkflow(question, workflows);
  if (guide) return {
    content: `Here’s how to ${guide.title.toLowerCase()} in ${app.name}.\n\n${guide.steps.map((step, index) => `${index + 1}. ${step.instruction}`).join('\n')}`,
    source: guide.title,
    workflowId: guide.id
  };

  const article = matchWorkflow(question, articles);
  if (article) return { content: article.answer, source: article.question };

  if (previousWorkflow && followup.test(question)) {
    const requested = question.match(/\bstep (\d+)\b/i);
    const detail = question.match(/\b(?:what|how) about (?:the )?([a-z-]+)/i)?.[1]?.toLowerCase();
    const selected = requested ? Number(requested[1]) - 1
      : detail ? previousWorkflow.steps.findIndex(step => step.target.includes(detail) || step.instruction.toLowerCase().includes(detail))
      : /\blast\b/i.test(question) ? previousWorkflow.steps.length - 1
      : /\bfirst\b/i.test(question) ? 0 : -1;
    const step = previousWorkflow.steps[selected];
    if (step) return {
      content: `Step ${selected + 1} of “${previousWorkflow.title}”\n\n${step.instruction}`,
      source: previousWorkflow.title, workflowId: previousWorkflow.id
    };
    if (/\bnext\b/i.test(question)) return {
      content: `Which step have you reached in “${previousWorkflow.title}”? Ask me about a step number, or start the walkthrough inside the app.`,
      source: previousWorkflow.title, workflowId: previousWorkflow.id
    };
  }

  const screens = routes.map(route => ({
    ...route, title: route.title ?? route.route, aliases: [route.route.replaceAll('-', ' ')]
  }));
  const screen = matchWorkflow(question, screens);
  const finding = /\b(where|find|screen|page|open|see)\b/i.test(question);
  if (screen && finding) {
    const labels = [...new Set(screen.controls?.map(control => control.label) ?? screen.targets ?? [])];
    return { content: `Look for “${screen.title}” in ${app.name}.${labels.length ? ` The analyzed controls on this screen include ${labels.join(', ')}.` : ''}`, source: screen.title };
  }
  const task = /\b(how|register|create|submit|add|select|click|choose)\b/i.test(question);
  if (finding || task) {
    const controls = new Map();
    for (const route of screens) for (const control of route.controls ?? []) {
      const key = control.label.toLowerCase();
      const entry = controls.get(key) ?? { title: control.label, type: control.type, aliases: [], screens: [] };
      entry.aliases.push(control.id.replaceAll('-', ' '));
      entry.screens.push(route.title);
      controls.set(key, entry);
    }
    const control = matchWorkflow(question, [...controls.values()]);
    if (control) {
      const action = task && ['a', 'button'].includes(control.type) ? 'Select' : 'Look for';
      return { content: `${action} “${control.title}” on ${control.screens.map(title => `“${title}”`).join(' or ')} in ${app.name}.`, source: 'Uploaded HTML · screen controls' };
    }
  }

  const passages = screens.flatMap(route => (route.passages ?? []).map(({ heading, text }) => ({
    title: heading || route.title, aliases: [text], text, screen: route.title
  })));
  const passage = matchWorkflow(question, passages);
  if (passage) return { content: passage.text, source: `Uploaded HTML · ${passage.screen}` };

  if (describe.test(question)) return { content: intro, source: routes.length ? 'Application knowledge' : null };

  const suggestions = [...workflows.slice(0, 3).map(item => item.title), ...articles.slice(0, 2).map(item => item.question)];
  return { content: suggestions.length
    ? `I don’t have a confirmed answer to that in ${app.name} yet. Try asking about ${suggestions.map(item => `“${item}”`).join(', ')}.`
    : `I couldn’t find an answer to that in the uploaded HTML for ${app.name}. If the information is on another screen, upload that page’s HTML.` };
}
