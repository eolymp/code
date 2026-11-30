const vscode = require('vscode');
const api = require('./api');
const contests = require('./contests');
const ecm = require('./ecm');

const t = vscode.l10n.t;
const FAMILIES = { cpp: 'cpp', py: 'python' };
const RUNNING = ['PENDING', 'PROVISIONING', 'INITIALIZING', 'TESTING'];
const VERDICTS = {
  ACCEPTED: 'accepted',
  WRONG_ANSWER: 'wrong-answer',
  TIME_LIMIT_EXCEEDED: 'time-limit',
  CPU_EXHAUSTED: 'time-limit',
  MEMORY_OVERFLOW: 'memory-limit',
  RUNTIME_ERROR: 'runtime-error',
  IDLENESS_LIMIT_EXCEEDED: 'idleness-limit',
  PARTIALLY_CORRECT: 'partial',
};

function verdictOf(item) {
  if (item.status === 'PENDING') return 'waiting';
  if (RUNNING.includes(item.status)) return 'testing';
  if (item.status === 'ERROR') return 'compilation-error';
  if (item.status === 'SKIPPED' || item.status === 'BLOCKED') return 'skipped';
  if (item.status === 'TIMEOUT') return 'time-limit';
  return (item.status === 'COMPLETE' && VERDICTS[item.verdict]) || 'failed';
}

function resultOf(item) {
  const judged = item.status === 'COMPLETE';
  return {
    index: item.index || 0,
    verdict: verdictOf(item),
    score: item.score || 0,
    maxScore: item.cost || 0,
    time: judged ? item.timeUsage || 0 : undefined,
    memory: judged ? Number(item.memoryUsage) || 0 : undefined,
  };
}

function create(account) {
  const locale = () => vscode.env.language.slice(0, 2);
  const get = async (route, input) => {
    const token = await account.token();
    try {
      return await api.get(token, route, input);
    } catch (err) {
      if (!token || err.status !== 401) throw err;
      return api.get(undefined, route, input);
    }
  };

  const searchProblems = async (query) => {
    const text = query.trim();
    const number = api.numberIn(text);
    const input = number !== undefined ? { filters: { number: [{ is: 'EQUAL', value: number }] } } : { search: text };
    const { items = [] } = await get('/problems', { ...input, size: 30, locale: locale() });
    return items.map((p) => ({ id: p.id, label: `${p.number}. ${p.title}`, description: t('{0}% accepted', Math.round((p.acceptanceRate || 0) * 100)) }));
  };

  const examplesOf = (examples) => Promise.all(examples.map(async (e) => ({ input: await api.text(e.inputUrl), answer: await api.text(e.answerUrl) })));

  const pick = (items, language) => {
    const offered = items.filter((r) => r.lang === FAMILIES[language]);
    const preferred = vscode.workspace.getConfiguration('judge').get('runtimes')[language] || [];
    return preferred.map((id) => offered.find((r) => r.id === id)).find(Boolean) || offered[0];
  };

  const loadProblem = async (id) => {
    const { problem } = await get(`/problems/${id}`, { locale: locale() });
    const { items = [] } = await get(`/problems/${id}/templates`, { size: 100 });
    const tests = await examplesOf(problem.examples || []);
    const templates = {};
    for (const [lang, family] of Object.entries(FAMILIES)) {
      const template = items.find((item) => typeof item.source === 'string' && String(item.runtime).startsWith(`${family}:`));
      if (template) templates[lang] = template.source.replace(/\r\n/g, '\n');
    }
    return { name: `${problem.number} ${problem.title}`, url: problem.spaceLink, tests, templates };
  };

  const render = async (root, base) => {
    const texts = new Map(await Promise.all([...ecm.refsOf(root, base)].map(async (url) => [url, await api.text(url)])));
    const labels = {
      'problem-input': t('Input'),
      'problem-output': t('Output'),
      'problem-interaction': t('Interaction'),
      'problem-scoring': t('Scoring'),
      'problem-note': t('Note'),
      'problem-examples': t('Examples'),
      example: t('Example'),
      exampleOf: (index) => t('Example {0}', index),
      seconds: (value) => new Intl.NumberFormat(vscode.env.language, { style: 'unit', unit: 'second', unitDisplay: 'long' }).format(value),
      megabytes: (value) => new Intl.NumberFormat(vscode.env.language, { style: 'unit', unit: 'megabyte', unitDisplay: 'long' }).format(value),
      pdfOnly: t('This statement is only available as a PDF.'),
      download: t('Download'),
    };
    return ecm.toHtml(root, { labels, texts, base });
  };

  const routeOf = (problem) => (problem.contest ? `/contests/${problem.contest}/problems/${problem.id}` : `/problems/${problem.id}`);

  const base = (problem, found) => (found && found.spaceLink) || problem.url || 'https://eolymp.com/';

  const loadStatement = async (problem) => {
    const { problem: found } = await get(routeOf(problem), { locale: locale(), extra: ['CONTENT_RENDER'] });
    return { title: found.title || '', html: await render((found.content && found.content.render) || { type: 'document' }, base(problem, found)) };
  };

  const hasEditorial = async (problem) => {
    const { editorial } = await get(`${routeOf(problem)}/editorial`, { locale: locale() }).catch((err) => {
      if ([403, 404].includes(err.status)) return {};
      throw err;
    });
    return Boolean(editorial);
  };

  const loadEditorial = async (problem) => {
    const title = t('Editorial');
    const { editorial } = await get(`${routeOf(problem)}/editorial`, { locale: locale(), extra: ['CONTENT_RENDER'] }).catch((err) => {
      if ([403, 404].includes(err.status)) return {};
      throw err;
    });
    const root = editorial && editorial.content && editorial.content.render;
    if (!root || !(root.children || []).length) return { title, empty: { title: t('No editorial'), message: t('This problem has no editorial in your language yet.') } };
    const heading = root.children[0].type === 'heading' ? '' : `<h1>${ecm.escape(title)}</h1>`;
    return { title, html: heading + await render(root, base(problem)) };
  };

  const createSubmission = async (problem, { language, source }) => {
    const token = await account.token(true);
    const base = problem.contest ? `/contests/${problem.contest}/problems/${problem.id}` : `/problems/${problem.id}`;
    const { items = [] } = await api.get(token, `${base}/runtime`);
    const runtime = pick(items, language);
    if (!runtime) throw new Error(t('This problem does not take solutions in this language.'));
    const created = problem.contest
      ? await api.post(token, `${base}/submissions`, { lang: runtime.id, source })
      : await api.post(token, '/submissions', { problemId: problem.id, lang: runtime.id, source });
    return created.submissionId;
  };

  const watchSubmission = async (problem, id, update, signal) => {
    const token = await account.token();
    const route = problem.contest ? `/contests/${problem.contest}/submissions/${id}/watch` : `/submissions/${id}/watch`;
    for await (const { submission } of await api.stream(token, route, { extra: ['GROUPS', 'RUNS'] }, signal)) {
      const done = !RUNNING.includes(submission.status);
      update({
        ...resultOf(submission),
        id: submission.id,
        label: `#${submission.id.slice(0, 8).toUpperCase()}`,
        url: submission.spaceLink || problem.url,
        message: submission.error || (done && submission.errorUrl ? await api.text(submission.errorUrl).catch((err) => err.message) : ''),
        children: (submission.groups || []).map((group) => ({
          ...resultOf(group),
          kind: 'testset',
          children: (group.runs || []).map((run) => ({ ...resultOf(run), kind: 'test' })),
        })),
      });
    }
  };

  return { id: 'eolymp', label: 'Eolymp', signIn: () => account.token(true), onDidChangeAccount: account.onDidChange, searchProblems, loadProblem, loadStatement, hasEditorial, loadEditorial, createSubmission, watchSubmission, ...contests.create(account, { get, locale, pick, examplesOf, families: Object.keys(FAMILIES) }) };
}

module.exports = { create };
