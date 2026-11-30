const vscode = require('vscode');
const path = require('path');
const { page } = require('./page');

const t = vscode.l10n.t;
const KINDS = {
  statement: { load: 'loadStatement', loading: () => t('Loading the statement…'), failed: (message) => t('Could not load the statement: {0}', message) },
  editorial: { load: 'loadEditorial', check: 'hasEditorial', loading: () => t('Loading the editorial…'), failed: (message) => t('Could not load the editorial: {0}', message) },
};

function escape(text) {
  return String(text).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

function iconOf(kind) {
  return { dark: vscode.Uri.file(path.join(__dirname, `${kind}-dark.svg`)), light: vscode.Uri.file(path.join(__dirname, `${kind}-light.svg`)) };
}

function create(judges, refresh) {
  const open = new Map();
  const known = new Map();

  const checks = [];
  let checking = 0;

  const forms = () => {
    const lines = { one: t('{0} line'), other: t('{0} lines') };
    const few = t('{0} lines (few)');
    const many = t('{0} lines (many)');
    if (few !== '{0} lines (few)') lines.few = few;
    if (many !== '{0} lines (many)') lines.many = many;
    return lines;
  };

  const labels = () => escape(JSON.stringify({ lines: forms(), copy: t('Copy'), copied: t('Copied') }));

  const render = (view, title, body) => {
    const asset = (name) => String(view.panel.webview.asWebviewUri(vscode.Uri.file(path.join(__dirname, name))));
    view.panel.title = title;
    view.panel.webview.html = page(view.panel.webview, 'statement.html', { body, labels: labels(), katexCss: asset('katex/katex.min.css'), katexJs: asset('katex/katex.min.js'), view: asset('statement-view.js') });
  };

  const load = async (kind, dir, link) => {
    const judge = judges.get(link.judge);
    const { load: method, loading, failed } = KINDS[kind];
    if (!judge || !judge[method]) return;
    let view = open.get(kind);
    if (!view) {
      const panel = vscode.window.createWebviewPanel(`cp.${kind}`, path.basename(dir), { viewColumn: vscode.ViewColumn.Beside, preserveFocus: true }, { enableFindWidget: true, enableScripts: true, localResourceRoots: [vscode.Uri.file(__dirname)] });
      panel.iconPath = iconOf(kind);
      panel.webview.onDidReceiveMessage((message) => {
        if (message && message.type === 'copy' && typeof message.text === 'string') vscode.env.clipboard.writeText(message.text);
      });
      view = { panel };
      open.set(kind, view);
      panel.onDidDispose(() => open.delete(kind));
    }
    view.dir = dir;
    view.failed = false;
    if (view.loading) view.loading.abort();
    const mine = new AbortController();
    view.loading = mine;
    const live = () => !mine.signal.aborted && open.get(kind) === view;
    render(view, path.basename(dir), `<p class="state">${escape(loading())}</p>`);
    try {
      const doc = await judge[method]({ id: link.id, url: link.url, contest: link.contest });
      if (!live()) return;
      const body = doc.empty ? `<div class="empty ${kind}"><h2>${escape(doc.empty.title)}</h2><p>${escape(doc.empty.message)}</p></div>` : doc.html;
      render(view, doc.title || path.basename(dir), body);
    } catch (err) {
      if (!live()) return;
      view.failed = true;
      render(view, path.basename(dir), `<p class="state error">${escape(failed(err.message))}</p>`);
    }
  };

  const show = async (kind, dir) => {
    if (!dir) return;
    try {
      const link = await judges.linkOf(dir, KINDS[kind].load);
      if (!link) return;
      const view = open.get(kind);
      if (view && view.dir === dir && !view.failed) view.panel.reveal(undefined, true);
      else {
        await load(kind, dir, link);
        const shown = open.get(kind);
        if (shown && shown.dir === dir) shown.panel.reveal(undefined, true);
      }
    } catch (err) {
      if (!(err instanceof vscode.CancellationError)) vscode.window.showErrorMessage(KINDS[kind].failed(err.message));
    }
  };

  const follow = (dir) => {
    if (!dir) return;
    for (const [kind, view] of open) {
      if (view.dir === dir) continue;
      const link = judges.linkIn(dir, KINDS[kind].load);
      if (link) load(kind, dir, link);
    }
  };

  const next = () => {
    if (checking >= 2 || !checks.length) return;
    const { key, run } = checks.shift();
    checking += 1;
    run().then((found) => {
      known.set(key, found);
      if (found) refresh();
    }, () => {
      known.set(key, false);
      setTimeout(() => { if (known.get(key) === false) known.delete(key); }, 60000);
    }).finally(() => {
      checking -= 1;
      next();
    });
    next();
  };

  const present = (kind, dir, link) => {
    const { check } = KINDS[kind];
    if (!check) return true;
    const judge = judges.get(link.judge);
    if (!judge[check]) return true;
    const key = `${kind}:${link.judge}:${link.contest || ''}:${link.id}`;
    if (!known.has(key)) {
      known.set(key, undefined);
      checks.push({ key, run: () => judge[check]({ id: link.id, url: link.url, contest: link.contest }) });
      next();
    }
    return known.get(key) === true;
  };

  const signedIn = () => {
    known.clear();
    refresh();
    for (const [kind, view] of open) {
      if (!view.failed) continue;
      const link = judges.linkIn(view.dir, KINDS[kind].load);
      if (link) load(kind, view.dir, link);
    }
  };

  const watched = [];
  const watch = (judge) => { if (judge.onDidChangeAccount) watched.push(judge.onDidChangeAccount(signedIn)); };
  judges.all().forEach(watch);
  watched.push(judges.onDidRegister(watch));

  const kindsIn = (dir) => Object.keys(KINDS).filter((kind) => {
    const link = judges.linkIn(dir, KINDS[kind].load);
    return link && present(kind, dir, link);
  });

  return { show, follow, kindsIn, iconOf, dispose: () => watched.forEach((item) => item.dispose()) };
}

module.exports = { create };
