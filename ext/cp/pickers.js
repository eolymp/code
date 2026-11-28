const vscode = require('vscode');

const t = vscode.l10n.t;

function pickFrom(box, fill) {
  return new Promise((resolve) => {
    box.onDidHide(() => { box.hidden = true; });
    let picked;
    box.onDidAccept(() => {
      const item = box.selectedItems[0];
      if (!item || box.busy) return;
      picked = item.value;
      box.hide();
    });
    box.onDidHide(() => {
      box.dispose();
      resolve(picked);
    });
    fill();
    box.show();
  });
}

function searchBox(search, { title, placeholder }) {
  const box = vscode.window.createQuickPick();
  let asked = 0;
  let timer;
  const look = () => {
    asked += 1;
    const mine = asked;
    box.busy = true;
    search(box.value).then((items) => {
      if (mine !== asked) return;
      box.title = title;
      box.items = items.map((item) => ({ ...item, alwaysShow: true }));
      box.busy = false;
    }, (err) => {
      if (mine !== asked) return;
      box.title = t('Could not search: {0}', err.message);
      box.items = [];
      box.busy = false;
    });
  };
  box.title = title;
  box.placeholder = placeholder;
  box.onDidChangeValue(() => {
    box.busy = true;
    clearTimeout(timer);
    timer = setTimeout(look, 250);
  });
  box.onDidHide(() => {
    clearTimeout(timer);
    asked += 1;
  });
  return pickFrom(box, look);
}

function listBox(load, { title, placeholder }) {
  const box = vscode.window.createQuickPick();
  box.title = title;
  box.placeholder = placeholder;
  box.matchOnDescription = true;
  return pickFrom(box, () => {
    box.busy = true;
    load().then((items) => {
      if (box.hidden) return;
      box.items = items;
      box.busy = false;
    }, (err) => {
      if (box.hidden) return;
      box.title = t('Could not search: {0}', err.message);
      box.busy = false;
    });
  });
}

module.exports = { searchBox, listBox };
