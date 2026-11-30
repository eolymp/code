const katex = require('./katex/katex.min.js');

const SECTIONS = ['problem-input', 'problem-output', 'problem-interaction', 'problem-scoring', 'problem-note', 'problem-examples'];
const MARKS = [['bold', 'strong'], ['italic', 'em'], ['underline', 'u'], ['strikethrough', 's']];

function escape(text) {
  return String(text ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

function safeUrl(url, base) {
  try {
    const found = new URL(url || '', base);
    return found.protocol === 'https:' || found.protocol === 'http:' ? found.href : '';
  } catch {
    return '';
  }
}

function math(exp, displayMode) {
  const html = katex.renderToString(exp || '', { output: 'mathml', throwOnError: false, displayMode });
  const start = html.indexOf('<math');
  const end = html.lastIndexOf('</math>');
  return start >= 0 && end > start ? html.slice(start, end + 7) : `<code>${escape(exp)}</code>`;
}

function pre(text, attrs = {}) {
  const data = Object.entries(attrs).filter(([, value]) => value).map(([key, value]) => ` data-${key}="${escape(value)}"`).join('');
  return `<pre${data}><code>${escape(String(text ?? '').replace(/\r?\n$/, ''))}</code></pre>`;
}

function refsOf(node, base, found = new Set()) {
  if (node.type === 'problem-example-hint') {
    for (const key of ['input-ref', 'output-ref']) {
      const url = safeUrl(node.attr && node.attr[key], base);
      if (url) found.add(url);
    }
  }
  for (const child of node.children || []) refsOf(child, base, found);
  return found;
}

function toHtml(root, { labels, texts, base }) {
  const link = (url) => safeUrl(url, base);
  const example = (attr, input, output) => {
    const index = Number(attr.index) || 0;
    const sample = (title, text) => pre(text, { title, footer: 'always' });
    return `<div data-example><p>${escape(index ? labels.exampleOf(index) : labels.example)}</p>${sample(labels['problem-input'], input)}${sample(labels['problem-output'], output)}</div>`;
  };

  const render = (node) => {
    const attr = node.attr || {};
    const kids = () => (node.children || []).map(render).join('');
    switch (node.type) {
      case 'document':
      case 'context':
      case 'card':
      case 'div':
      case 'flex': return `<div>${kids()}</div>`;
      case 'grid':
      case 'row':
      case 'column': return `<div data-layout="${node.type}">${kids()}</div>`;
      case 'p': return `<p>${kids()}</p>`;
      case 'span': {
        const style = new Set(String(attr.style || '').toLowerCase().split(' '));
        if (style.has('ai-trap')) return '';
        if (style.has('math')) return math(attr.text, false);
        if (style.has('code')) return `<code>${escape(attr.text)}</code>`;
        return MARKS.filter(([name]) => style.has(name)).reduce((html, [, tag]) => `<${tag}>${html}</${tag}>`, escape(attr.text));
      }
      case 'inline-math': return math(attr.exp, false);
      case 'math': return math(attr.exp, true);
      case 'inline-code': return `<code>${escape(attr.source || attr.text)}</code>`;
      case 'code': return pre(attr.source, { lang: attr.lang, title: attr.title });
      case 'tabs': {
        const tabs = (node.children || []).filter((tab) => tab.type === 'tab');
        return tabs.length ? `<div data-tabs>${tabs.map((tab) => `<section data-tab="${escape((tab.attr && tab.attr.title) || '')}">${(tab.children || []).map(render).join('')}</section>`).join('')}</div>` : '';
      }
      case 'heading': {
        const level = Math.min(Math.max(Number(attr.level) || 3, 1), 3);
        return `<h${level}>${kids()}</h${level}>`;
      }
      case 'a': {
        const href = link(attr.href);
        return href ? `<a href="${escape(href)}">${kids()}</a>` : kids();
      }
      case 'img': {
        const src = link(attr.src).replace(/^http:/, 'https:');
        const size = ['width', 'height'].filter((key) => Number(attr[key])).map((key) => ` ${key}="${Number(attr[key])}"`).join('');
        return src ? `<img src="${escape(src)}" alt="${escape(attr.alt)}"${size}>` : '';
      }
      case 'figure': return `<figure>${kids()}</figure>`;
      case 'list': return attr.type === 'numbered' ? `<ol>${kids()}</ol>` : `<ul>${kids()}</ul>`;
      case 'li': return `<li>${kids()}</li>`;
      case 'table': return `<table${attr.borders === 'true' ? ' data-borders' : ''}><tbody>${kids()}</tbody></table>`;
      case 'tr': return `<tr>${kids()}</tr>`;
      case 'td': {
        const tag = attr.header === 'true' ? 'th' : 'td';
        const span = ['colspan', 'rowspan'].filter((key) => Number(attr[key])).map((key) => ` ${key}="${Number(attr[key])}"`).join('');
        const align = [
          ['left', 'center', 'right'].includes(attr['h-align']) && `text-align:${attr['h-align']}`,
          ['top', 'middle', 'bottom'].includes(attr['v-align']) && `vertical-align:${attr['v-align']}`,
        ].filter(Boolean).join(';');
        return `<${tag}${span}${align ? ` style="${align}"` : ''}>${kids()}</${tag}>`;
      }
      case 'quote': return `<blockquote>${kids()}</blockquote>`;
      case 'epigraph': return `<blockquote data-epigraph>${kids()}</blockquote>`;
      case 'admonition': return `<aside data-callout="${escape(attr.type || 'note')}">${attr.title ? `<header>${escape(attr.title)}</header>` : ''}${kids()}</aside>`;
      case 'hr': return '<hr>';
      case 'problem-constraints': {
        const time = (Number(attr['cpu-limit-max']) || Number(attr['time-limit-max']) || 0) / 1000;
        const memory = (Number(attr['memory-limit-max']) || 0) / 1048576;
        const parts = [time && ['time', labels.seconds(time)], memory && ['memory', labels.megabytes(memory)]].filter(Boolean);
        return parts.length ? `<ul data-limits>${parts.map(([kind, text]) => `<li data-limit="${kind}">${escape(text)}</li>`).join('')}</ul>` : '';
      }
      case 'problem-attachments': return node.children && node.children.length ? `<ul data-attachments>${kids()}</ul>` : '';
      case 'problem-attachment': {
        const href = link(attr.link);
        return href ? `<li><a href="${escape(href)}">${escape(attr.name || href)}</a></li>` : '';
      }
      case 'problem-example-inline': return example(attr, attr.input, attr.output) + kids();
      case 'problem-example-hint': return example(attr, texts.get(link(attr['input-ref'])), texts.get(link(attr['output-ref']))) + kids();
      case 'embedded-pdf': {
        const src = link(attr.src);
        return src ? `<p>${escape(labels.pdfOnly)} <a href="${escape(src)}">${escape(labels.download)}</a></p>` : '';
      }
      default:
        if (SECTIONS.includes(node.type)) return node.children && node.children.length ? `<section><h2>${escape(labels[node.type])}</h2>${kids()}</section>` : '';
        return kids();
    }
  };

  return render(root);
}

module.exports = { toHtml, refsOf, escape };
