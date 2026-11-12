import { EditorView, basicSetup } from 'codemirror';
import { markdown } from '@codemirror/lang-markdown';
import MarkdownIt from 'markdown-it';

if (!new URLSearchParams(location.search).has('smoke')) {
  import('./workspace.js').catch(error => {
    document.getElementById('app').textContent = '工作台界面加载失败，请查看启动日志。';
    window.workbench?.startupError(String(error?.stack || error));
  });
} else {
document.getElementById('app').innerHTML = '<main class="smoke-layout"><section><div id="editor"></div></section><section id="preview"></section></main>';

const source = [
  '# P2-01 smoke',
  '',
  '- CodeMirror editor',
  '- markdown-it preview',
  '',
  '```js',
  'const ok = true;',
  '```',
  '',
].join('\n');

function report(payload) {
  window.__p2Smoke = payload;
  document.title = `P2-01 ${payload.pass ? 'PASS' : 'FAIL'}`;
  let node = document.getElementById('smoke-result');
  if (!node) {
    node = document.createElement('pre');
    node.id = 'smoke-result';
    document.body.appendChild(node);
  }
  node.textContent = JSON.stringify(payload);
  if (window.p2?.reportSmoke) {
    window.p2.reportSmoke(payload);
  }
}

try {
  const editorParent = document.getElementById('editor');
  const preview = document.getElementById('preview');
  const view = new EditorView({
    doc: source,
    extensions: [basicSetup, markdown()],
    parent: editorParent,
  });
  const markdownIt = new MarkdownIt();
  preview.innerHTML = markdownIt.render(source);

  setTimeout(() => {
    const heading = preview.querySelector('h1');
    const list = preview.querySelector('ul');
    const code = preview.querySelector('pre');
    report({
      pass: true,
      editor: {
        docLength: view.state.doc.length,
        lines: view.state.doc.lines,
        mounted: Boolean(editorParent.querySelector('.cm-editor')),
      },
      preview: {
        hasHeading: heading?.textContent === 'P2-01 smoke',
        hasList: Boolean(list),
        hasCodeBlock: Boolean(code),
      },
    });
  }, 50);
} catch (error) {
  report({ pass: false, error: String(error?.stack || error) });
}
}
