const vscode = require('vscode');
const path = require('path');
const ws = require('./workspace');
const submission = require('./submission');
const { searchBox, listBox } = require('./pickers');

const t = vscode.l10n.t;

function declared() {
  return vscode.extensions.all.filter((extension) => extension.packageJSON.cp && extension.packageJSON.cp.contests);
}

function create(createProblem, refresh) {
  const judges = new Map();
  const registered = new vscode.EventEmitter();

  const submitters = () => [...judges.values()].filter((judge) => judge.createSubmission && judge.watchSubmission);

  const dirOf = (document) => {
    if (document.uri.scheme !== 'file' || !ws.langOf(document.fileName)) return undefined;
    const dir = path.dirname(document.fileName);
    if (ws.linkOf(dir)) return dir;
    const folder = vscode.workspace.getWorkspaceFolder(document.uri);
    return folder && path.relative(folder.uri.fsPath, dir) !== '' && !ws.contestOf(dir) ? dir : undefined;
  };

  const readers = () => [...judges.values()].filter((judge) => judge.loadStatement);

  const mark = () => {
    const editor = vscode.window.activeTextEditor;
    const dir = editor && dirOf(editor.document);
    vscode.commands.executeCommand('setContext', 'cp.submittable', Boolean(dir && submitters().length));
    vscode.commands.executeCommand('setContext', 'cp.readable', Boolean(dir && readers().length));
  };

  const announce = () => {
    vscode.commands.executeCommand('setContext', 'cp.hasJudges', judges.size > 0);
    vscode.commands.executeCommand('setContext', 'cp.hasReaders', readers().length > 0);
    mark();
  };

  const register = (judge) => {
    judges.set(judge.id, judge);
    announce();
    refresh();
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
    if (!judge || !judge.createSubmission || !judge.watchSubmission) throw new Error(t('{0} is not installed or does not take solutions.', judge ? judge.label : id));
    return judge;
  };

  const linkTo = async (dir, { among = submitters, judgeOf = submitterOf, title: where = t('Where to submit') } = {}) => {
    const home = path.dirname(dir);
    const contest = ws.contestOf(home);
    if (contest && !judges.get(contest.judge)) await Promise.allSettled(declared().map((extension) => extension.activate()));
    const judge = contest ? judgeOf(contest.judge) : await choose(among(), where);
    if (!judge) return undefined;
    if (judge.signIn) await judge.signIn();
    const title = t('Which problem is {0}?', path.basename(dir));
    if (contest && judge.listContestProblems) {
      const list = async () => (await judge.listContestProblems(contest.id, { signIn: true }))
        .map((problem, index) => ({ label: `${ws.letterOf(index).toUpperCase()}. ${problem.name || ''}`, value: { problem, letter: ws.letterOf(index) } }));
      const picked = await listBox(list, { placeholder: title });
      if (!picked) return undefined;
      const problem = await judge.loadContestProblem(contest.id, { ...picked.problem, url: picked.problem.url || contest.url });
      ws.saveExamples(dir, problem.tests || []);
      ws.saveLink(path.join(dir, ws.LINK), { judge: judge.id, id: String(problem.id), url: problem.url, contest: contest.id, letter: picked.letter });
    } else {
      const found = await problemFrom(judge, title);
      if (!found) return undefined;
      const problem = await judge.loadProblem(found.id);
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
      id = await judge.createSubmission(problem, { language: ws.langOf(file), source: editor.document.getText() });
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
      const problem = await judge.loadProblem(found.id);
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

  const problemFrom = (judge, title) => searchBox(
    async (query) => (await judge.searchProblems(query)).map((problem) => ({ label: problem.label, description: problem.description, value: problem })),
    { title, placeholder: t('Search problems on {0}', judge.label) },
  );

  const find = async () => {
    if (!vscode.workspace.workspaceFolders) {
      vscode.window.showErrorMessage(t('Open a folder first: problems are created in it.'));
      return;
    }
    const judge = await choose([...judges.values()], t('Where to look for a problem'));
    if (!judge) return;
    const found = await problemFrom(judge);
    if (found) open(judge, found);
  };

  const linkIn = (dir, method) => {
    const link = ws.linkOf(dir);
    const judge = link && judges.get(link.judge);
    return judge && judge[method] ? link : undefined;
  };

  const readerOf = (id, method) => {
    const judge = judges.get(id);
    if (!(judge && judge[method])) throw new Error(t('{0} does not show this for its problems.', judge ? judge.label : id));
    return judge;
  };

  const readableLinkOf = async (dir, method) => {
    const saved = ws.linkOf(dir);
    if (saved && !judges.get(saved.judge)) await Promise.allSettled(declared().map((extension) => extension.activate()));
    const link = saved || await linkTo(dir, {
      among: () => readers().filter((judge) => judge[method]),
      judgeOf: (id) => readerOf(id, method),
      title: t('Where to look for a problem'),
    });
    if (link) readerOf(link.judge, method);
    return link;
  };

  return { register, find, submit, mark, dirOf, linkIn, linkOf: readableLinkOf, declared, onDidRegister: registered.event, all: () => [...judges.values()], get: (id) => judges.get(id) };
}

module.exports = { create };
