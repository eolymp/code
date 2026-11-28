const vscode = require('vscode');
const path = require('path');
const ws = require('./workspace');
const submission = require('./submission');

const t = vscode.l10n.t;

function declared() {
  return vscode.extensions.all.filter((extension) => extension.packageJSON.cp && extension.packageJSON.cp.contests);
}

function create(createProblem, refresh) {
  const judges = new Map();
  const registered = new vscode.EventEmitter();

  const submitters = () => [...judges.values()].filter((judge) => judge.submit && judge.watch);

  const dirOf = (document) => {
    const folder = document.uri.scheme === 'file' && ws.langOf(document.fileName) ? vscode.workspace.getWorkspaceFolder(document.uri) : undefined;
    const dir = folder && path.dirname(document.fileName);
    if (!dir || ws.contestOf(dir)) return undefined;
    return path.relative(folder.uri.fsPath, dir) !== '' || ws.linkOf(dir) ? dir : undefined;
  };

  const mark = () => {
    const editor = vscode.window.activeTextEditor;
    vscode.commands.executeCommand('setContext', 'cp.submittable', Boolean(editor && dirOf(editor.document) && submitters().length));
  };

  const announce = () => {
    vscode.commands.executeCommand('setContext', 'cp.hasJudges', judges.size > 0);
    mark();
  };

  const register = (judge) => {
    judges.set(judge.id, judge);
    announce();
    registered.fire(judge);
    return new vscode.Disposable(() => {
      judges.delete(judge.id);
      announce();
    });
  };

  const choose = async (all, placeHolder) => {
    if (all.length < 2) return all[0];
    const chosen = await vscode.window.showQuickPick(all.map((judge) => ({ label: judge.label, judge })), { placeHolder });
    return chosen && chosen.judge;
  };

  const submitterOf = (id) => {
    const judge = judges.get(id);
    if (!judge || !judge.submit || !judge.watch) throw new Error(t('{0} is not installed or does not take solutions.', judge ? judge.label : id));
    return judge;
  };

  const linkTo = async (dir) => {
    const home = path.dirname(dir);
    const contest = ws.contestOf(home);
    const judge = contest ? submitterOf(contest.judge) : await choose(submitters(), t('Where to submit'));
    if (!judge) return undefined;
    if (judge.signIn) await judge.signIn();
    if (contest && judge.loadContest) {
      const loaded = await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: t('Loading the contest problems…') }, () => judge.loadContest(contest.id, { signIn: true }));
      const items = loaded.problems.map((problem, index) => ({ problem, letter: ws.letterOf(index), label: `${ws.letterOf(index).toUpperCase()}. ${problem.name || ''}` }));
      if (!items.length) throw new Error(t('the contest does not show this problem yet.'));
      const picked = await vscode.window.showQuickPick(items, { placeHolder: t('Which problem is {0}?', path.basename(dir)) });
      if (!picked) return undefined;
      ws.saveExamples(dir, picked.problem.tests || []);
      ws.saveLink(path.join(dir, ws.LINK), { judge: judge.id, id: String(picked.problem.id), url: picked.problem.url, contest: contest.id, letter: picked.letter });
    } else {
      const found = await searchFor(judge, t('Which problem is {0}?', path.basename(dir)));
      if (!found) return undefined;
      const problem = await judge.load(found.id);
      ws.saveExamples(dir, problem.tests || []);
      ws.saveLink(path.join(dir, ws.LINK), { judge: judge.id, id: String(found.id), url: problem.url });
    }
    refresh();
    return ws.linkOf(dir);
  };

  const submit = async () => {
    const editor = vscode.window.activeTextEditor;
    const dir = editor && dirOf(editor.document);
    if (!dir) return;
    const file = editor.document.fileName;
    let link = ws.linkOf(dir);
    let judge;
    try {
      if (!link) link = await linkTo(dir);
      if (!link) return;
      judge = submitterOf(link.judge);
    } catch (err) {
      if (!(err instanceof vscode.CancellationError)) vscode.window.showErrorMessage(t('Could not submit {0}: {1}', path.basename(file), err.message));
      return;
    }
    const problem = { id: link.id, url: link.url, contest: link.contest };
    let id;
    try {
      id = await judge.submit(problem, { language: ws.langOf(file), source: editor.document.getText() });
    } catch (err) {
      if (!(err instanceof vscode.CancellationError)) vscode.window.showErrorMessage(t('Could not submit {0}: {1}', path.basename(file), err.message));
    }
    if (!id) return;
    try {
      await submission.watch(judge, problem, id, file);
    } catch (err) {
      vscode.window.showErrorMessage(t('{0} is submitted, but its testing could not be followed: {1}', path.basename(file), err.message));
    }
  };

  const open = async (judge, found) => {
    try {
      const problem = await judge.load(found.id);
      const dir = await createProblem(problem.name, problem.templates);
      if (!dir) return;
      ws.saveExamples(dir, problem.tests || []);
      ws.saveLink(path.join(dir, ws.LINK), { judge: judge.id, id: String(found.id), url: problem.url });
      refresh();
      mark();
    } catch (err) {
      vscode.window.showErrorMessage(t('Could not open the problem: {0}', err.message));
    }
  };

  const searchFor = (judge, title) => new Promise((resolve) => {
    const box = vscode.window.createQuickPick();
    let asked = 0;
    let timer;
    let picked;
    const look = () => {
      asked += 1;
      const mine = asked;
      box.busy = true;
      judge.search(box.value).then((found) => {
        if (mine !== asked) return;
        box.title = title;
        box.items = found.map((problem) => ({ label: problem.label, description: problem.description, alwaysShow: true, problem }));
        box.busy = false;
      }, (err) => {
        if (mine !== asked) return;
        box.title = t('Could not search: {0}', err.message);
        box.items = [];
        box.busy = false;
      });
    };
    box.title = title;
    box.placeholder = t('Search problems on {0}', judge.label);
    box.onDidChangeValue(() => {
      box.busy = true;
      clearTimeout(timer);
      timer = setTimeout(look, 250);
    });
    box.onDidAccept(() => {
      const item = box.selectedItems[0];
      if (!item || box.busy) return;
      picked = item.problem;
      box.hide();
    });
    box.onDidHide(() => {
      clearTimeout(timer);
      asked += 1;
      box.dispose();
      resolve(picked);
    });
    box.show();
    look();
  });

  const find = async () => {
    if (!vscode.workspace.workspaceFolders) {
      vscode.window.showErrorMessage(t('Open a folder first: problems are created in it.'));
      return;
    }
    const judge = await choose([...judges.values()], t('Where to look for a problem'));
    if (!judge) return;
    const found = await searchFor(judge);
    if (found) open(judge, found);
  };

  return { register, find, submit, mark, declared, onDidRegister: registered.event, all: () => [...judges.values()], get: (id) => judges.get(id) };
}

module.exports = { create };
