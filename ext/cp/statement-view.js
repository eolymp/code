(() => {
  const vscode = acquireVsCodeApi();
  const labels = JSON.parse(document.body.dataset.labels || '{}');
  const LANGS = {
    asm: 'Assembly', bf: 'BF', c: 'C', cpp: 'C++', csharp: 'C#', d: 'D', dart: 'Dart', go: 'Go', haskell: 'Haskell', java: 'Java',
    javascript: 'JavaScript', kotlin: 'Kotlin', lua: 'Lua', mysql: 'MySQL', pascal: 'Pascal', perl: 'Perl', php: 'PHP', plain: 'Plain Text',
    python: 'Python', ruby: 'Ruby', rust: 'Rust', swift: 'Swift',
  };
  const make = (tag, cls, text) => {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text !== undefined) node.textContent = text;
    return node;
  };
  const plural = new Intl.PluralRules(document.documentElement.lang || undefined);
  const format = (template, value) => String(template || '').replace('{0}', value);

  for (const math of document.querySelectorAll('math')) {
    const tex = math.querySelector('annotation[encoding="application/x-tex"]');
    if (!tex || !window.katex) continue;
    const display = math.getAttribute('display') === 'block';
    const out = make(display ? 'div' : 'span', display ? 'math-display' : 'math-inline');
    out.dir = 'ltr';
    try {
      window.katex.render(tex.textContent, out, { displayMode: display, throwOnError: false, output: 'html' });
      math.replaceWith(out);
    } catch {
      continue;
    }
  }

  for (const pre of document.querySelectorAll('pre')) {
    const text = pre.textContent;
    const lines = text ? text.split('\n').length : 0;
    const name = pre.dataset.lang ? LANGS[pre.dataset.lang.split(':')[0]] || pre.dataset.lang : '';
    const box = make('div', 'snippet');
    pre.replaceWith(box);
    if (pre.dataset.title) box.append(make('div', 'snippet-toolbar', pre.dataset.title));
    pre.className = 'snippet-content';
    box.append(pre);
    const always = pre.dataset.footer === 'always';
    if (!(always || lines >= 7) || !(name || text)) continue;
    const footer = make('div', 'snippet-footer');
    footer.append(make('span', 'snippet-name', name));
    footer.append(make('span', 'snippet-meta', format((labels.lines || {})[plural.select(lines)] || (labels.lines || {}).other, lines)));
    footer.append(make('span', 'snippet-meta', new Intl.NumberFormat(document.documentElement.lang || undefined, { style: 'unit', unit: 'byte', unitDisplay: 'short' }).format(new TextEncoder().encode(text).length)));
    const actions = make('span', 'snippet-actions');
    const copy = make('button', 'snippet-button copy');
    copy.type = 'button';
    copy.title = labels.copy || '';
    copy.setAttribute('aria-label', labels.copy || '');
    let reset;
    copy.addEventListener('click', () => {
      vscode.postMessage({ type: 'copy', text });
      copy.classList.add('done');
      copy.title = labels.copied || '';
      clearTimeout(reset);
      reset = setTimeout(() => {
        copy.classList.remove('done');
        copy.title = labels.copy || '';
      }, 4000);
    });
    actions.append(copy);
    footer.append(actions);
    box.append(footer);
  }

  document.querySelectorAll('[data-tabs]').forEach((tabs) => {
    const panels = [...tabs.children].filter((child) => child.matches('[data-tab]'));
    if (!panels.length) return;
    const list = make('div', 'tabs-list');
    list.setAttribute('role', 'tablist');
    const buttons = panels.map((panel) => {
      const button = make('button', 'tabs-trigger', panel.dataset.tab);
      button.type = 'button';
      button.setAttribute('role', 'tab');
      list.append(button);
      return button;
    });
    const select = (index, focus) => {
      panels.forEach((panel, i) => { panel.hidden = i !== index; });
      buttons.forEach((button, i) => {
        button.setAttribute('aria-selected', String(i === index));
        button.tabIndex = i === index ? 0 : -1;
      });
      if (focus) buttons[index].focus();
    };
    buttons.forEach((button, index) => {
      button.addEventListener('click', () => select(index));
      button.addEventListener('keydown', (event) => {
        const step = { ArrowRight: 1, ArrowLeft: -1 }[event.key];
        if (!step) return;
        event.preventDefault();
        select((index + step + buttons.length) % buttons.length, true);
      });
    });
    tabs.prepend(list);
    tabs.classList.add('tabs-ready');
    select(0);
  });
})();
