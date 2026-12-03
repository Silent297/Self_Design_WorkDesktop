import { syntaxTree } from '@codemirror/language';
import { Decoration, EditorView, ViewPlugin, WidgetType } from '@codemirror/view';
import { wikiLinkAt } from './note-wiki.js';

export const noteWikiSyntax = {
  defineNodes: ['NoteWikiLink', 'NoteWikiImage'],
  parseInline: [{
    name: 'NoteWikiLink', before: 'Link',
    parse(context, next, pos) {
      if ((next !== 91 && next !== 33) || context.hasOpenLink) return -1;
      const link = wikiLinkAt(context.text, pos - context.offset);
      if (!link) return -1;
      return context.addElement(context.elt(link.image ? 'NoteWikiImage' : 'NoteWikiLink', pos, context.offset + link.end));
    },
  }],
};

class Bullet extends WidgetType {
  toDOM(view) {
    const element = view.dom.ownerDocument.createElement('span');
    element.className = 'note-inline-bullet';
    element.textContent = '•';
    element.setAttribute('aria-hidden', 'true');
    return element;
  }
}

class TaskCheckbox extends WidgetType {
  constructor(checked) { super(); this.checked = checked; }
  eq(other) { return other.checked === this.checked; }
  toDOM(view) {
    const input = view.dom.ownerDocument.createElement('input');
    input.type = 'checkbox';
    input.checked = this.checked;
    input.className = 'note-inline-task';
    input.setAttribute('aria-label', '切换任务完成状态');
    input.addEventListener('mousedown', event => event.preventDefault());
    input.addEventListener('change', () => {
      const from = view.posAtDOM(input);
      const marker = view.state.sliceDoc(from, from + 3);
      if (/^\[[ xX]\]$/.test(marker)) {
        view.dispatch({ changes: { from: from + 1, to: from + 2, insert: input.checked ? 'x' : ' ' }, userEvent: 'input' });
      }
    });
    return input;
  }
}

const hidden = Decoration.replace({});
const bullet = Decoration.replace({ widget: new Bullet() });
const quoteLine = Decoration.line({ class: 'note-inline-quote' });
const headingLines = Array.from({ length: 6 }, (_, level) => Decoration.line({ class: `note-inline-heading note-inline-heading-${level + 1}` }));
const styles = {
  StrongEmphasis: [Decoration.mark({ tagName: 'strong' }), 'EmphasisMark'],
  Emphasis: [Decoration.mark({ tagName: 'em' }), 'EmphasisMark'],
  Strikethrough: [Decoration.mark({ tagName: 's' }), 'StrikethroughMark'],
  InlineCode: [Decoration.mark({ tagName: 'code', class: 'note-inline-code' }), 'CodeMark'],
};

function linkParts(state, node) {
  if (node.name === 'NoteWikiLink') {
    const link = wikiLinkAt(state.sliceDoc(node.from, node.to), 0);
    return link && { from: node.from + link.labelStart, to: node.to - 2, target: link.target, kind: 'wiki' };
  }
  const url = node.getChild('URL');
  if (node.name === 'Autolink' && url) {
    return { from: url.from, to: url.to, target: state.sliceDoc(url.from, url.to), kind: 'markdown' };
  }
  if (!url && !node.getChild('LinkLabel')) return null;
  const [start, end] = node.getChildren('LinkMark');
  return start && end && { from: start.to, to: end.from, kind: 'markdown',
    ...(url ? { target: state.sliceDoc(url.from, url.to).replace(/^<(.*)>$/, '$1') } : {}) };
}

function inlineDecorations(view) {
  const { state } = view;
  const { doc } = state;
  // Keep every line touched by a selection editable, even when the selection spans multiple blocks.
  const editing = view.hasFocus || view.compositionStarted
    ? state.selection.ranges.map(range => ({ from: doc.lineAt(range.from).from, to: doc.lineAt(range.to).to })) : [];
  const showingSource = (from, to) => editing.some(range => from <= range.to && to >= range.from);
  const ranges = [];
  const add = (decoration, from, to) => { if (from < to) ranges.push(decoration.range(from, to)); };
  const hide = (from, to) => { if (doc.lineAt(from).number === doc.lineAt(to).number) add(hidden, from, to); };
  const afterSpaces = end => end + /^\s*/.exec(state.sliceDoc(end, doc.lineAt(end).to))[0].length;
  const seen = new Set();

  for (const visible of view.visibleRanges) {
    syntaxTree(state).iterate({ ...visible, enter(ref) {
      const key = `${ref.type.id}:${ref.from}:${ref.to}`;
      if (seen.has(key)) return;
      seen.add(key);
      const { name, from, to } = ref;
      const heading = /^(?:ATX|Setext)Heading([1-6])$/.exec(name);
      if (heading) {
        ranges.push(headingLines[Number(heading[1]) - 1].range(doc.lineAt(from).from));
        if (!showingSource(from, to)) for (const marker of ref.node.getChildren('HeaderMark')) hide(marker.from, afterSpaces(marker.to));
      } else if (Object.hasOwn(styles, name)) {
        const [mark, delimiter] = styles[name];
        add(mark, from, to);
        if (!showingSource(from, to)) for (const marker of ref.node.getChildren(delimiter)) hide(marker.from, marker.to);
      } else if (name === 'QuoteMark') {
        ranges.push(quoteLine.range(doc.lineAt(from).from));
        if (!showingSource(from, to)) hide(from, afterSpaces(to));
      } else if (name === 'ListMark' && !showingSource(from, to) && /^[-+*]$/.test(state.sliceDoc(from, to))) {
        add(ref.node.nextSibling?.name === 'Task' ? hidden : bullet, from, afterSpaces(to));
      } else if (name === 'TaskMarker' && !showingSource(from, to)) {
        add(Decoration.replace({ widget: new TaskCheckbox(state.sliceDoc(from, to).toLowerCase() === '[x]') }), from, to);
      } else if (['NoteWikiLink', 'Link', 'Autolink'].includes(name) && doc.lineAt(from).number === doc.lineAt(to).number) {
        const link = linkParts(state, ref.node);
        if (!link || link.from >= link.to) return;
        const mark = Decoration.mark({ class: 'note-inline-link',
          ...(link.target ? { attributes: { 'data-note-target': link.target, 'data-note-kind': link.kind } } : {}) });
        add(mark, link.from, link.to);
        if (!showingSource(from, to)) {
          hide(from, link.from);
          hide(link.to, to);
        }
      }
    } });
  }
  return Decoration.set(ranges, true);
}

export function inlineMarkdown(onLink) {
  const decorations = ViewPlugin.fromClass(class {
    constructor(view) { this.decorations = inlineDecorations(view); }
    update(update) {
      if (update.docChanged || update.selectionSet || update.focusChanged || update.viewportChanged ||
          syntaxTree(update.startState) !== syntaxTree(update.state)) {
        this.decorations = inlineDecorations(update.view);
      }
    }
  }, { decorations: plugin => plugin.decorations });
  return [decorations, EditorView.lineWrapping, EditorView.domEventHandlers({
    mousedown(event) {
      const link = event.target.closest?.('.note-inline-link[data-note-target]');
      if (!link || event.button !== 0 || (!event.ctrlKey && !event.metaKey)) return false;
      event.preventDefault();
      void onLink(link);
      return true;
    },
  })];
}
