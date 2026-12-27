import { HighlightStyle, syntaxHighlighting, type LanguageSupport } from '@codemirror/language';
import { javascript } from '@codemirror/lang-javascript';
import { json } from '@codemirror/lang-json';
import { python } from '@codemirror/lang-python';
import { sql } from '@codemirror/lang-sql';
import { RangeSetBuilder, type Extension } from '@codemirror/state';
import { Decoration, EditorView, GutterMarker, gutter } from '@codemirror/view';
import { tags } from '@lezer/highlight';
import type { DiffLine } from '@specgate/core/browser';

/**
 * Restrained Linear monochrome-first syntax palette designed to keep
 * semantic code tokens crisp without fighting crimson/emerald diff tints.
 */
const specGateHighlightStyle = HighlightStyle.define([
  { tag: [tags.keyword, tags.controlKeyword, tags.moduleKeyword], color: '#C4C4CC', fontWeight: '500' },
  { tag: [tags.operatorKeyword, tags.definitionKeyword], color: '#A1A1AA' },
  { tag: [tags.function(tags.variableName), tags.function(tags.propertyName)], color: '#F4F4F5' },
  { tag: [tags.className, tags.typeName, tags.namespace], color: '#9DB8D9' },
  { tag: [tags.string, tags.special(tags.string)], color: '#9AC5B0' },
  { tag: [tags.number, tags.bool, tags.null, tags.atom], color: '#D4B483' },
  { tag: [tags.propertyName, tags.attributeName], color: '#D4D4D8' },
  { tag: [tags.variableName, tags.definition(tags.variableName)], color: '#E4E4E7' },
  { tag: [tags.comment, tags.lineComment, tags.blockComment], color: '#5A5A64', fontStyle: 'italic' },
  { tag: [tags.punctuation, tags.bracket, tags.operator, tags.separator], color: '#71717A' },
  { tag: [tags.meta, tags.annotation], color: '#B4B4BE' },
  { tag: [tags.regexp], color: '#D4A5A5' },
]);

export const specGateEditorTheme = EditorView.theme(
  {
    '&': {
      color: '#D4D4D8',
      backgroundColor: '#0C0C0F',
    },
    '.cm-content': {
      fontFamily: 'var(--font-mono)',
    },
    '&.cm-focused': {
      outline: 'none',
    },
    '.cm-selectionBackground, ::selection': {
      backgroundColor: 'rgba(255, 255, 255, 0.14) !important',
    },
    '.cm-activeLine': {
      backgroundColor: 'transparent',
    },
    '.cm-activeLineGutter': {
      backgroundColor: 'transparent',
    },
  },
  { dark: true }
);

export const specGateSyntaxExtension: Extension = syntaxHighlighting(specGateHighlightStyle);

export function resolveLanguageExtension(language: string, filePath: string): LanguageSupport | null {
  const lang = language.toLowerCase();
  const lowerPath = filePath.toLowerCase();

  if (lang === 'tsx' || lowerPath.endsWith('.tsx')) {
    return javascript({ typescript: true, jsx: true });
  }
  if (lang === 'ts' || lang === 'typescript' || lowerPath.endsWith('.ts') || lowerPath.endsWith('.mts')) {
    return javascript({ typescript: true, jsx: false });
  }
  if (lang === 'jsx' || lowerPath.endsWith('.jsx')) {
    return javascript({ typescript: false, jsx: true });
  }
  if (
    lang === 'js' ||
    lang === 'javascript' ||
    lowerPath.endsWith('.js') ||
    lowerPath.endsWith('.mjs') ||
    lowerPath.endsWith('.cjs')
  ) {
    return javascript({ typescript: false, jsx: false });
  }
  if (lang === 'py' || lang === 'python' || lowerPath.endsWith('.py')) {
    return python();
  }
  if (lang === 'sql' || lowerPath.endsWith('.sql')) {
    return sql();
  }
  if (lang === 'json' || lowerPath.endsWith('.json')) {
    return json();
  }
  return null;
}

class DiffGutterMarker extends GutterMarker {
  constructor(
    private readonly oldLine: number | null,
    private readonly newLine: number | null,
    private readonly type: DiffLine['type']
  ) {
    super();
  }

  override toDOM(): HTMLElement {
    const row = document.createElement('div');
    row.className = 'cm-diff-gutter-row';
    row.dataset.type = this.type;

    const oldSpan = document.createElement('span');
    oldSpan.className = 'cm-diff-gutter-old';
    oldSpan.textContent = this.oldLine !== null ? String(this.oldLine) : '';

    const newSpan = document.createElement('span');
    newSpan.className = 'cm-diff-gutter-new';
    newSpan.textContent = this.newLine !== null ? String(this.newLine) : '';

    const signSpan = document.createElement('span');
    signSpan.className = 'cm-diff-gutter-sign';
    signSpan.textContent = this.type === 'add' ? '+' : this.type === 'del' ? '−' : ' ';

    row.append(oldSpan, newSpan, signSpan);
    return row;
  }

  override eq(other: GutterMarker): boolean {
    if (!(other instanceof DiffGutterMarker)) return false;
    return (
      this.oldLine === other.oldLine &&
      this.newLine === other.newLine &&
      this.type === other.type
    );
  }
}

export function createDiffDecorationsExtension(
  lines: DiffLine[],
  cheatLineNumbers: Set<number>
): Extension[] {
  const addLineDeco = Decoration.line({ class: 'cm-diff-line-add' });
  const delLineDeco = Decoration.line({ class: 'cm-diff-line-del' });
  const cheatLineDeco = Decoration.line({ class: 'cm-diff-line-cheat' });

  const lineDecorations = EditorView.decorations.compute(['doc'], (state) => {
    const builder = new RangeSetBuilder<Decoration>();
    const total = Math.min(state.doc.lines, lines.length);

    for (let i = 0; i < total; i++) {
      const diffLine = lines[i];
      if (!diffLine) continue;
      const docLine = state.doc.line(i + 1);
      const isCheatLine =
        (diffLine.newLine !== null && cheatLineNumbers.has(diffLine.newLine)) ||
        (diffLine.oldLine !== null && cheatLineNumbers.has(diffLine.oldLine));

      if (isCheatLine && diffLine.type !== 'context') {
        builder.add(docLine.from, docLine.from, cheatLineDeco);
      } else if (diffLine.type === 'add') {
        builder.add(docLine.from, docLine.from, addLineDeco);
      } else if (diffLine.type === 'del') {
        builder.add(docLine.from, docLine.from, delLineDeco);
      }
    }

    return builder.finish();
  });

  const diffGutter = gutter({
    class: 'cm-diff-gutter',
    lineMarker(view, lineBlock) {
      const lineObj = view.state.doc.lineAt(lineBlock.from);
      const idx = lineObj.number - 1;
      const diffLine = lines[idx];
      if (!diffLine) return null;
      return new DiffGutterMarker(diffLine.oldLine, diffLine.newLine, diffLine.type);
    },
    initialSpacer() {
      return new DiffGutterMarker(999, 999, 'context');
    },
  });

  return [lineDecorations, diffGutter];
}
