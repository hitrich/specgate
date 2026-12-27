import path from 'node:path';
import ts from 'typescript';
import type { DiffHunk } from '@specgate/core';
import { detectLanguage } from './diff-parser.js';

export interface SymbolRange {
  name: string;
  kind: string;
  startLine: number;
  endLine: number;
  exported: boolean;
}

export interface FileGraphNode {
  filePath: string;
  language: string;
  symbols: string[];
  exports: string[];
  imports: string[];
  calls: string[];
  symbolRanges: SymbolRange[];
}

const JS_BUILTIN_CALLS = new Set([
  'log',
  'warn',
  'error',
  'info',
  'debug',
  'push',
  'pop',
  'shift',
  'unshift',
  'map',
  'filter',
  'reduce',
  'forEach',
  'find',
  'some',
  'every',
  'includes',
  'indexOf',
  'slice',
  'splice',
  'join',
  'split',
  'trim',
  'replace',
  'match',
  'matchAll',
  'test',
  'exec',
  'toString',
  'valueOf',
  'toLowerCase',
  'toUpperCase',
  'startsWith',
  'endsWith',
  'keys',
  'values',
  'entries',
  'from',
  'isArray',
  'assign',
  'freeze',
  'parse',
  'stringify',
  'resolve',
  'reject',
  'all',
  'then',
  'catch',
  'finally',
  'get',
  'set',
  'has',
  'delete',
  'add',
  'clear',
  'sort',
  'flat',
  'flatMap',
  'min',
  'max',
  'floor',
  'ceil',
  'round',
  'abs',
  'now',
  'require',
]);

const PY_BUILTIN_CALLS = new Set([
  'if',
  'elif',
  'for',
  'while',
  'def',
  'class',
  'return',
  'yield',
  'with',
  'except',
  'assert',
  'raise',
  'lambda',
  'print',
  'len',
  'str',
  'int',
  'float',
  'bool',
  'dict',
  'list',
  'set',
  'tuple',
  'range',
  'enumerate',
  'zip',
  'map',
  'filter',
  'sorted',
  'reversed',
  'min',
  'max',
  'sum',
  'abs',
  'round',
  'any',
  'all',
  'isinstance',
  'issubclass',
  'hasattr',
  'getattr',
  'setattr',
  'type',
  'super',
  'object',
  'open',
  'format',
  'append',
  'extend',
  'update',
  'items',
  'keys',
  'values',
  'get',
  'pop',
  'join',
  'split',
  'strip',
  'lower',
  'upper',
  'replace',
  'startswith',
  'endswith',
]);

const GENERIC_OBJECTS = new Set([
  'console',
  'Object',
  'Array',
  'Math',
  'JSON',
  'Promise',
  'Number',
  'String',
  'Boolean',
  'Date',
  'RegExp',
  'Error',
  'Map',
  'Set',
  'Buffer',
  'process',
  'window',
  'document',
  'this',
  'super',
]);

function dedupe(items: Iterable<string>): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of items) {
    const trimmed = item.trim();
    if (trimmed && !seen.has(trimmed)) {
      seen.add(trimmed);
      out.push(trimmed);
    }
  }
  return out;
}

function scriptKindForLanguage(language: string): ts.ScriptKind {
  switch (language) {
    case 'tsx':
      return ts.ScriptKind.TSX;
    case 'jsx':
      return ts.ScriptKind.JSX;
    case 'javascript':
      return ts.ScriptKind.JS;
    default:
      return ts.ScriptKind.TS;
  }
}

function hasExportModifier(node: ts.Node): { exported: boolean; isDefault: boolean } {
  if (!ts.canHaveModifiers(node)) {
    return { exported: false, isDefault: false };
  }
  const mods = ts.getModifiers(node);
  if (!mods) {
    return { exported: false, isDefault: false };
  }
  let exported = false;
  let isDefault = false;
  for (const mod of mods) {
    if (mod.kind === ts.SyntaxKind.ExportKeyword) exported = true;
    if (mod.kind === ts.SyntaxKind.DefaultKeyword) isDefault = true;
  }
  return { exported, isDefault };
}

function classifyJsSymbolKind(name: string, language: string, isFunctionLike: boolean): string {
  if (/^use[A-Z]/.test(name)) {
    return 'hook';
  }
  if (isFunctionLike && (language === 'tsx' || language === 'jsx') && /^[A-Z]/.test(name)) {
    return 'component';
  }
  return isFunctionLike ? 'function' : 'variable';
}

function isFunctionLikeInitializer(expr: ts.Expression | undefined): boolean {
  if (!expr) return false;
  if (ts.isArrowFunction(expr) || ts.isFunctionExpression(expr)) {
    return true;
  }
  if (ts.isCallExpression(expr)) {
    const callee = expr.expression.getText();
    if (
      /(?:^|\.)(?:memo|forwardRef|useCallback|lazy|createContext|defineComponent)$/.test(callee)
    ) {
      return true;
    }
  }
  return false;
}

function extractTypeScriptGraph(
  filePath: string,
  content: string,
  language: string
): FileGraphNode {
  const sourceFile = ts.createSourceFile(
    filePath,
    content,
    ts.ScriptTarget.Latest,
    true,
    scriptKindForLanguage(language)
  );

  const symbols: string[] = [];
  const exportsList: string[] = [];
  const imports: string[] = [];
  const calls: string[] = [];
  const symbolRanges: SymbolRange[] = [];

  const getLineRange = (node: ts.Node): { startLine: number; endLine: number } => {
    const startLine =
      sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line + 1;
    const endPos = Math.max(node.getStart(sourceFile), node.getEnd() - 1);
    const endLine = sourceFile.getLineAndCharacterOfPosition(endPos).line + 1;
    return { startLine, endLine: Math.max(startLine, endLine) };
  };

  const recordSymbol = (
    name: string,
    kind: string,
    node: ts.Node,
    exported: boolean
  ) => {
    if (!name) return;
    const { startLine, endLine } = getLineRange(node);
    symbols.push(name);
    if (exported) {
      exportsList.push(name);
    }
    symbolRanges.push({ name, kind, startLine, endLine, exported });
  };

  const visit = (node: ts.Node, currentClass: string | null) => {
    // 1. Imports
    if (ts.isImportDeclaration(node)) {
      if (ts.isStringLiteral(node.moduleSpecifier)) {
        imports.push(node.moduleSpecifier.text);
      }
    } else if (ts.isImportEqualsDeclaration(node)) {
      if (
        ts.isExternalModuleReference(node.moduleReference) &&
        ts.isStringLiteral(node.moduleReference.expression)
      ) {
        imports.push(node.moduleReference.expression.text);
      }
    } else if (ts.isExportDeclaration(node)) {
      if (node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) {
        imports.push(node.moduleSpecifier.text);
      }
      if (node.exportClause && ts.isNamedExports(node.exportClause)) {
        for (const el of node.exportClause.elements) {
          exportsList.push(el.name.text);
        }
      }
    } else if (ts.isExportAssignment(node)) {
      exportsList.push('default');
      if (ts.isIdentifier(node.expression)) {
        exportsList.push(node.expression.text);
      }
    }

    // 2. Declarations
    if (ts.isFunctionDeclaration(node)) {
      const { exported } = hasExportModifier(node);
      const name = node.name?.text ?? (exported ? 'default' : '');
      if (name) {
        const kind = classifyJsSymbolKind(name, language, true);
        recordSymbol(name, kind, node, exported);
      }
    } else if (ts.isClassDeclaration(node)) {
      const { exported } = hasExportModifier(node);
      const className = node.name?.text ?? (exported ? 'default' : '');
      if (className) {
        recordSymbol(className, 'class', node, exported);
      }
      ts.forEachChild(node, (child) => visit(child, className || currentClass));
      return;
    } else if (
      (ts.isMethodDeclaration(node) ||
        ts.isGetAccessorDeclaration(node) ||
        ts.isSetAccessorDeclaration(node)) &&
      currentClass
    ) {
      const methodName = ts.isIdentifier(node.name) || ts.isStringLiteral(node.name)
        ? node.name.text
        : '';
      if (methodName) {
        recordSymbol(`${currentClass}.${methodName}`, 'method', node, false);
      }
    } else if (ts.isInterfaceDeclaration(node)) {
      const { exported } = hasExportModifier(node);
      recordSymbol(node.name.text, 'interface', node, exported);
    } else if (ts.isTypeAliasDeclaration(node)) {
      const { exported } = hasExportModifier(node);
      recordSymbol(node.name.text, 'type', node, exported);
    } else if (ts.isEnumDeclaration(node)) {
      const { exported } = hasExportModifier(node);
      recordSymbol(node.name.text, 'enum', node, exported);
    } else if (ts.isVariableStatement(node) && ts.isSourceFile(node.parent)) {
      const { exported } = hasExportModifier(node);
      for (const decl of node.declarationList.declarations) {
        if (ts.isIdentifier(decl.name)) {
          const isFn = isFunctionLikeInitializer(decl.initializer);
          if (exported || isFn || /^[A-Z][A-Z0-9_]{2,}$/.test(decl.name.text)) {
            const kind = classifyJsSymbolKind(decl.name.text, language, isFn);
            recordSymbol(decl.name.text, kind, node, exported);
          }
        }
      }
    }

    // 3. Call expressions & dynamic imports / require
    if (ts.isCallExpression(node)) {
      if (
        node.expression.kind === ts.SyntaxKind.ImportKeyword &&
        node.arguments.length > 0 &&
        node.arguments[0] &&
        ts.isStringLiteral(node.arguments[0])
      ) {
        imports.push(node.arguments[0].text);
      } else if (ts.isIdentifier(node.expression)) {
        const fnName = node.expression.text;
        if (
          fnName === 'require' &&
          node.arguments.length > 0 &&
          node.arguments[0] &&
          ts.isStringLiteral(node.arguments[0])
        ) {
          imports.push(node.arguments[0].text);
        } else if (!JS_BUILTIN_CALLS.has(fnName)) {
          calls.push(fnName);
        }
      } else if (ts.isPropertyAccessExpression(node.expression)) {
        const propName = node.expression.name.text;
        if (!JS_BUILTIN_CALLS.has(propName)) {
          calls.push(propName);
          if (
            ts.isIdentifier(node.expression.expression) &&
            !GENERIC_OBJECTS.has(node.expression.expression.text)
          ) {
            calls.push(`${node.expression.expression.text}.${propName}`);
          }
        }
      }
    }

    // 4. JSX component references (connects React pages -> components!)
    if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
      const tagName = node.tagName.getText(sourceFile);
      if (/^[A-Z][A-Za-z0-9_.]*$/.test(tagName)) {
        calls.push(tagName);
      }
    }

    ts.forEachChild(node, (child) => visit(child, currentClass));
  };

  visit(sourceFile, null);

  return {
    filePath,
    language,
    symbols: dedupe(symbols),
    exports: dedupe(exportsList),
    imports: dedupe(imports),
    calls: dedupe(calls),
    symbolRanges,
  };
}

function stripPythonComment(line: string): string {
  let inSingle = false;
  let inDouble = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '\\' && (inSingle || inDouble)) {
      i++;
      continue;
    }
    if (ch === "'" && !inDouble) {
      inSingle = !inSingle;
    } else if (ch === '"' && !inSingle) {
      inDouble = !inDouble;
    } else if (ch === '#' && !inSingle && !inDouble) {
      return line.slice(0, i);
    }
  }
  return line;
}

function extractPythonGraph(filePath: string, content: string): FileGraphNode {
  const lines = content.replace(/\r\n?/g, '\n').split('\n');
  const symbols: string[] = [];
  const exportsList: string[] = [];
  const explicitAllExports: string[] = [];
  const imports: string[] = [];
  const calls: string[] = [];
  const symbolRanges: SymbolRange[] = [];

  interface OpenBlock {
    name: string;
    kind: string;
    indent: number;
    startLine: number;
    exported: boolean;
    rangeIndex: number;
  }

  const blockStack: OpenBlock[] = [];
  let inTripleQuote: '"""' | "'''" | null = null;
  let pendingDecoratorStart: number | null = null;
  let pendingFromImport: { modulePath: string; buffer: string } | null = null;
  let lastCodeLine = 0;

  const closeBlocksAbove = (indent: number, closingLine: number) => {
    while (blockStack.length > 0) {
      const top = blockStack[blockStack.length - 1];
      if (!top || indent > top.indent) break;
      blockStack.pop();
      const range = symbolRanges[top.rangeIndex];
      if (range) {
        range.endLine = Math.max(range.startLine, closingLine);
      }
    }
  };

  for (let i = 0; i < lines.length; i++) {
    const lineNum = i + 1;
    const rawLine = lines[i] ?? '';

    // Track triple-quoted string literals / docstrings cleanly
    if (inTripleQuote) {
      const closeIdx = rawLine.indexOf(inTripleQuote);
      if (closeIdx !== -1) {
        inTripleQuote = null;
      }
      lastCodeLine = lineNum;
      continue;
    }

    const codeLine = stripPythonComment(rawLine);
    const trimmed = codeLine.trim();

    if (!trimmed) {
      continue;
    }

    // Handle multi-line `from foo import (\n a,\n b\n)`
    if (pendingFromImport) {
      pendingFromImport.buffer += ` ${trimmed}`;
      if (trimmed.includes(')')) {
        pendingFromImport = null;
      }
      lastCodeLine = lineNum;
      continue;
    }

    const indent = rawLine.match(/^(\s*)/)?.[1]?.replace(/\t/g, '    ').length ?? 0;

    // Check if triple-quoted block starts and doesn't end on same line
    const tripleDoubleCount = (codeLine.match(/"""/g) ?? []).length;
    const tripleSingleCount = (codeLine.match(/'''/g) ?? []).length;
    if (tripleDoubleCount % 2 === 1) {
      inTripleQuote = '"""';
      lastCodeLine = lineNum;
      continue;
    }
    if (tripleSingleCount % 2 === 1) {
      inTripleQuote = "'''";
      lastCodeLine = lineNum;
      continue;
    }

    // Close any open class/def blocks whose indentation ended
    if (!trimmed.startsWith('@')) {
      closeBlocksAbove(indent, Math.max(lastCodeLine, lineNum - 1));
    }

    // Decorator lines (FastAPI `@router.post(...)`, `@app.get(...)`, `@pytest.mark...`, etc.)
    if (trimmed.startsWith('@')) {
      closeBlocksAbove(indent, Math.max(lastCodeLine, lineNum - 1));
      if (pendingDecoratorStart === null) {
        pendingDecoratorStart = lineNum;
      }
      const routeMatch = trimmed.match(
        /^@([A-Za-z_][A-Za-z0-9_.]*)\.(get|post|put|patch|delete|options|head|route|api_route)\s*\(/i
      );
      if (routeMatch?.[1] && routeMatch[2]) {
        calls.push(`${routeMatch[1]}.${routeMatch[2].toLowerCase()}`);
      }
      lastCodeLine = lineNum;
      continue;
    }

    // `class Name...:`
    const classMatch = trimmed.match(/^class\s+([A-Za-z_][A-Za-z0-9_]*)\b/);
    if (classMatch?.[1]) {
      const name = classMatch[1];
      const startLine = pendingDecoratorStart ?? lineNum;
      pendingDecoratorStart = null;
      const exported = indent === 0 && !name.startsWith('_');
      symbols.push(name);
      if (exported) exportsList.push(name);
      const rangeIndex = symbolRanges.length;
      symbolRanges.push({
        name,
        kind: 'class',
        startLine,
        endLine: lineNum,
        exported,
      });
      blockStack.push({ name, kind: 'class', indent, startLine, exported, rangeIndex });
      lastCodeLine = lineNum;
      continue;
    }

    // `def name(...):` or `async def name(...):`
    const defMatch = trimmed.match(/^(?:async\s+)?def\s+([A-Za-z_][A-Za-z0-9_]*)\s*\(/);
    if (defMatch?.[1]) {
      const rawName = defMatch[1];
      const startLine = pendingDecoratorStart ?? lineNum;
      pendingDecoratorStart = null;
      const enclosingClass = [...blockStack].reverse().find((b) => b.kind === 'class');
      const fullName = enclosingClass ? `${enclosingClass.name}.${rawName}` : rawName;
      const exported = indent === 0 && !rawName.startsWith('_');
      symbols.push(fullName);
      if (exported) exportsList.push(rawName);
      const rangeIndex = symbolRanges.length;
      symbolRanges.push({
        name: fullName,
        kind: enclosingClass ? 'method' : 'function',
        startLine,
        endLine: lineNum,
        exported,
      });
      blockStack.push({
        name: fullName,
        kind: enclosingClass ? 'method' : 'function',
        indent,
        startLine,
        exported,
        rangeIndex,
      });
      lastCodeLine = lineNum;
      continue;
    }

    pendingDecoratorStart = null;

    // `from x.y import ...` (including relative `from .ledger import ...`)
    const fromMatch = trimmed.match(/^from\s+(\.+[A-Za-z0-9_.]*|[A-Za-z_][A-Za-z0-9_.]*)\s+import\s+(.+)$/);
    if (fromMatch?.[1] && fromMatch[2]) {
      const mod = fromMatch[1];
      const importedRest = fromMatch[2];
      imports.push(mod);
      if (mod.startsWith('.') && importedRest) {
        // For `from . import ledger`, also record `.ledger` so file resolution succeeds
        const names = importedRest
          .replace(/[()]/g, '')
          .split(',')
          .map((s) => s.trim().split(/\s+as\s+/)[0]?.trim() ?? '')
          .filter((s) => /^[A-Za-z_][A-Za-z0-9_]*$/.test(s));
        if (mod === '.' || mod === '..') {
          for (const nm of names) {
            imports.push(`${mod}${nm}`);
          }
        }
      }
      if (importedRest.includes('(') && !importedRest.includes(')')) {
        pendingFromImport = { modulePath: mod, buffer: importedRest };
      }
      lastCodeLine = lineNum;
      continue;
    }

    // `import a, b as c`
    const importMatch = trimmed.match(/^import\s+(.+)$/);
    if (importMatch?.[1]) {
      for (const part of importMatch[1].split(',')) {
        const mod = part.trim().split(/\s+as\s+/)[0]?.trim();
        if (mod && /^[A-Za-z_][A-Za-z0-9_.]*$/.test(mod)) {
          imports.push(mod);
        }
      }
      lastCodeLine = lineNum;
      continue;
    }

    // `__all__ = ["foo", "bar"]`
    const allMatch = trimmed.match(/^__all__\s*=\s*[\[(]([^\])]+)[\])]/);
    if (allMatch?.[1]) {
      for (const strMatch of allMatch[1].matchAll(/['"]([A-Za-z_][A-Za-z0-9_]*)['"]/g)) {
        if (strMatch[1]) explicitAllExports.push(strMatch[1]);
      }
    }

    // Extract call expressions from code line (strip quoted strings first to avoid prose noise)
    const noStrings = trimmed
      .replace(/"(?:\\.|[^"\\])*"/g, '""')
      .replace(/'(?:\\.|[^'\\])*'/g, "''");
    for (const callMatch of noStrings.matchAll(
      /(?:([A-Za-z_][A-Za-z0-9_]*)\.)?([A-Za-z_][A-Za-z0-9_]*)\s*\(/g
    )) {
      const obj = callMatch[1];
      const fn = callMatch[2];
      if (!fn || PY_BUILTIN_CALLS.has(fn)) continue;
      calls.push(fn);
      if (obj && obj !== 'self' && obj !== 'cls') {
        calls.push(`${obj}.${fn}`);
      }
    }

    lastCodeLine = lineNum;
  }

  closeBlocksAbove(-1, Math.max(lastCodeLine, lines.length));

  return {
    filePath,
    language: 'python',
    symbols: dedupe(symbols),
    exports: dedupe(explicitAllExports.length > 0 ? explicitAllExports : exportsList),
    imports: dedupe(imports),
    calls: dedupe(calls),
    symbolRanges,
  };
}

function extractSqlGraph(filePath: string, content: string): FileGraphNode {
  const lines = content.replace(/\r\n?/g, '\n').split('\n');
  const symbols: string[] = [];
  const imports: string[] = [];
  const calls: string[] = [];
  const symbolRanges: SymbolRange[] = [];

  for (let i = 0; i < lines.length; i++) {
    const lineNum = i + 1;
    const line = (lines[i] ?? '').replace(/--.*$/, '').trim();
    if (!line) continue;

    const createMatch = line.match(
      /^(?:CREATE\s+(?:OR\s+REPLACE\s+)?(?:UNIQUE\s+)?(TABLE|VIEW|INDEX|FUNCTION|PROCEDURE|TRIGGER|TYPE|SCHEMA)|ALTER\s+(TABLE))\s+(?:IF\s+NOT\s+EXISTS\s+)?(?:CONCURRENTLY\s+)?["`]?([A-Za-z_][A-Za-z0-9_.]*)["`]?/i
    );
    if (createMatch?.[3]) {
      const kind = (createMatch[1] ?? createMatch[2] ?? 'table').toLowerCase();
      const name = createMatch[3];
      let endLine = lineNum;
      for (let j = i; j < lines.length; j++) {
        endLine = j + 1;
        if ((lines[j] ?? '').includes(';')) break;
      }
      symbols.push(name);
      symbolRanges.push({ name, kind, startLine: lineNum, endLine, exported: true });
    }

    for (const refMatch of line.matchAll(
      /\b(?:REFERENCES|JOIN|FROM)\s+["`]?([A-Za-z_][A-Za-z0-9_.]*)["`]?/gi
    )) {
      if (refMatch[1]) {
        imports.push(refMatch[1]);
        calls.push(refMatch[1]);
      }
    }
  }

  return {
    filePath,
    language: 'sql',
    symbols: dedupe(symbols),
    exports: dedupe(symbols),
    imports: dedupe(imports),
    calls: dedupe(calls),
    symbolRanges,
  };
}

function extractMarkdownGraph(filePath: string, content: string): FileGraphNode {
  const lines = content.replace(/\r\n?/g, '\n').split('\n');
  const symbols: string[] = [];
  const symbolRanges: SymbolRange[] = [];
  let inFence = false;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] ?? '';
    if (/^\s*(?:```|~~~)/.test(line)) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;
    const heading = line.match(/^(#{1,4})\s+(.+?)\s*#*\s*$/);
    if (heading?.[2]) {
      const text = heading[2].replace(/[*_`]/g, '').trim();
      const clauseId = text.match(/^([A-Z][A-Z0-9]{1,7}-\d{1,4})\b/)?.[1];
      const name = clauseId ?? text.slice(0, 64);
      symbols.push(name);
      symbolRanges.push({
        name,
        kind: 'section',
        startLine: i + 1,
        endLine: i + 1,
        exported: true,
      });
    }
  }

  // Extend each section range until the next heading
  for (let i = 0; i < symbolRanges.length; i++) {
    const cur = symbolRanges[i];
    const next = symbolRanges[i + 1];
    if (cur) {
      cur.endLine = next ? Math.max(cur.startLine, next.startLine - 1) : lines.length;
    }
  }

  return {
    filePath,
    language: 'markdown',
    symbols: dedupe(symbols),
    exports: dedupe(symbols),
    imports: [],
    calls: [],
    symbolRanges,
  };
}

function extractConfigGraph(
  filePath: string,
  content: string,
  language: string
): FileGraphNode {
  const lines = content.replace(/\r\n?/g, '\n').split('\n');
  const symbols: string[] = [];
  const symbolRanges: SymbolRange[] = [];

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] ?? '';
    if (language === 'json') {
      const keyMatch = line.match(/^\s{2}"([^"]{1,60})"\s*:/);
      if (keyMatch?.[1]) {
        symbols.push(keyMatch[1]);
        symbolRanges.push({
          name: keyMatch[1],
          kind: 'key',
          startLine: i + 1,
          endLine: i + 1,
          exported: true,
        });
      }
    } else if (language === 'yaml' || language === 'toml') {
      const keyMatch = line.match(/^([A-Za-z0-9_.-]{1,60})\s*[:=]/);
      if (keyMatch?.[1]) {
        symbols.push(keyMatch[1]);
        symbolRanges.push({
          name: keyMatch[1],
          kind: 'key',
          startLine: i + 1,
          endLine: i + 1,
          exported: true,
        });
      }
    }
  }

  for (let i = 0; i < symbolRanges.length; i++) {
    const cur = symbolRanges[i];
    const next = symbolRanges[i + 1];
    if (cur) {
      cur.endLine = next ? Math.max(cur.startLine, next.startLine - 1) : lines.length;
    }
  }

  return {
    filePath,
    language,
    symbols: dedupe(symbols),
    exports: [],
    imports: [],
    calls: [],
    symbolRanges,
  };
}

function extractGenericCodeGraph(
  filePath: string,
  content: string,
  language: string
): FileGraphNode {
  const lines = content.replace(/\r\n?/g, '\n').split('\n');
  const symbols: string[] = [];
  const exportsList: string[] = [];
  const imports: string[] = [];
  const symbolRanges: SymbolRange[] = [];

  for (let i = 0; i < lines.length; i++) {
    const line = (lines[i] ?? '').trim();
    if (!line) continue;

    if (language === 'go') {
      const fnMatch = line.match(/^func\s+(?:\([^)]+\)\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*\(/);
      const typeMatch = line.match(/^type\s+([A-Za-z_][A-Za-z0-9_]*)\s+(?:struct|interface)\b/);
      const impMatch = line.match(/^(?:import\s+)?"([^"]+)"/);
      const name = fnMatch?.[1] ?? typeMatch?.[1];
      if (name) {
        const exported = /^[A-Z]/.test(name);
        symbols.push(name);
        if (exported) exportsList.push(name);
        symbolRanges.push({
          name,
          kind: fnMatch ? 'function' : 'type',
          startLine: i + 1,
          endLine: i + 1,
          exported,
        });
      }
      if (impMatch?.[1]) imports.push(impMatch[1]);
    } else if (language === 'rust') {
      const fnMatch = line.match(/^(?:pub\s+)?(?:async\s+)?fn\s+([A-Za-z_][A-Za-z0-9_]*)\b/);
      const typeMatch = line.match(/^(?:pub\s+)?(?:struct|enum|trait)\s+([A-Za-z_][A-Za-z0-9_]*)\b/);
      const useMatch = line.match(/^use\s+([A-Za-z0-9_:]+)/);
      const name = fnMatch?.[1] ?? typeMatch?.[1];
      if (name) {
        const exported = line.startsWith('pub ');
        symbols.push(name);
        if (exported) exportsList.push(name);
        symbolRanges.push({
          name,
          kind: fnMatch ? 'function' : 'type',
          startLine: i + 1,
          endLine: i + 1,
          exported,
        });
      }
      if (useMatch?.[1]) imports.push(useMatch[1]);
    }
  }

  return {
    filePath,
    language,
    symbols: dedupe(symbols),
    exports: dedupe(exportsList),
    imports: dedupe(imports),
    calls: [],
    symbolRanges,
  };
}

export function extractFileSymbolsAndImports(
  filePath: string,
  content: string,
  language?: string
): FileGraphNode {
  const lang = language || detectLanguage(filePath);
  if (!content || !content.trim()) {
    return {
      filePath,
      language: lang,
      symbols: [],
      exports: [],
      imports: [],
      calls: [],
      symbolRanges: [],
    };
  }

  if (lang === 'typescript' || lang === 'tsx' || lang === 'javascript' || lang === 'jsx') {
    return extractTypeScriptGraph(filePath, content, lang);
  }
  if (lang === 'python') {
    return extractPythonGraph(filePath, content);
  }
  if (lang === 'sql') {
    return extractSqlGraph(filePath, content);
  }
  if (lang === 'markdown') {
    return extractMarkdownGraph(filePath, content);
  }
  if (lang === 'json' || lang === 'yaml' || lang === 'toml') {
    return extractConfigGraph(filePath, content, lang);
  }
  return extractGenericCodeGraph(filePath, content, lang);
}

function extractInlineSymbolFromLine(line: string, language: string): string | null {
  const trimmed = line.trim();
  if (!trimmed) return null;

  if (
    language === 'typescript' ||
    language === 'tsx' ||
    language === 'javascript' ||
    language === 'jsx'
  ) {
    const fnMatch = trimmed.match(
      /^(?:export\s+(?:default\s+)?)?(?:async\s+)?function\s+([A-Za-z_$][A-Za-z0-9_$]*)\b/
    );
    if (fnMatch?.[1]) return fnMatch[1];

    const clsMatch = trimmed.match(
      /^(?:export\s+(?:default\s+)?)?(?:abstract\s+)?(?:class|interface|type|enum)\s+([A-Za-z_$][A-Za-z0-9_$]*)\b/
    );
    if (clsMatch?.[1]) return clsMatch[1];

    const varFnMatch = trimmed.match(
      /^(?:export\s+)?(?:const|let|var)\s+([A-Za-z_$][A-Za-z0-9_$]*)\s*(?::[^=]+)?=\s*(?:async\s+)?(?:\([^)]*\)|[A-Za-z_$][A-Za-z0-9_$]*)\s*=>/
    );
    if (varFnMatch?.[1]) return varFnMatch[1];

    const testMatch = trimmed.match(/^(?:it|test|describe)\s*\(\s*['"`]([^'"`]{2,60})['"`]/);
    if (testMatch?.[1]) return testMatch[1];
  } else if (language === 'python') {
    const pyMatch = trimmed.match(/^(?:async\s+)?(?:def|class)\s+([A-Za-z_][A-Za-z0-9_]*)\b/);
    if (pyMatch?.[1]) return pyMatch[1];
  } else if (language === 'sql') {
    const sqlMatch = trimmed.match(
      /^(?:CREATE\s+(?:OR\s+REPLACE\s+)?(?:UNIQUE\s+)?(?:TABLE|VIEW|INDEX|FUNCTION)|ALTER\s+TABLE)\s+(?:IF\s+NOT\s+EXISTS\s+)?["`]?([A-Za-z_][A-Za-z0-9_.]*)["`]?/i
    );
    if (sqlMatch?.[1]) return sqlMatch[1];
  } else if (language === 'markdown') {
    const mdMatch = trimmed.match(/^#{1,4}\s+(?:([A-Z][A-Z0-9]{1,7}-\d{1,4})\b|(.{2,50}))/);
    if (mdMatch?.[1]) return mdMatch[1];
    if (mdMatch?.[2]) return mdMatch[2].replace(/[*_`]/g, '').trim();
  } else if (language === 'go') {
    const goMatch = trimmed.match(/^func\s+(?:\([^)]+\)\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*\(/);
    if (goMatch?.[1]) return goMatch[1];
  } else if (language === 'rust') {
    const rsMatch = trimmed.match(/^(?:pub\s+)?(?:async\s+)?(?:fn|struct|enum|trait)\s+([A-Za-z_][A-Za-z0-9_]*)\b/);
    if (rsMatch?.[1]) return rsMatch[1];
  }

  return null;
}

export function annotateHunkSymbols(
  hunks: DiffHunk[],
  fileContents?: Record<string, string>
): DiffHunk[] {
  const graphCache = new Map<string, FileGraphNode>();

  const getGraphNode = (filePath: string, language: string): FileGraphNode | null => {
    const content = fileContents?.[filePath];
    if (content === undefined) return null;
    const cached = graphCache.get(filePath);
    if (cached) return cached;
    const parsed = extractFileSymbolsAndImports(filePath, content, language);
    graphCache.set(filePath, parsed);
    return parsed;
  };

  return hunks.map((hunk) => {
    const matchedSymbols: string[] = [...hunk.symbols];
    const node = getGraphNode(hunk.filePath, hunk.language);

    if (node && node.symbolRanges.length > 0) {
      // Collect active changed line numbers in the new file
      const touchedNewLines = new Set<number>();
      for (let i = 0; i < hunk.lines.length; i++) {
        const line = hunk.lines[i];
        if (!line) continue;
        if (line.type === 'add' && line.newLine !== null) {
          touchedNewLines.add(line.newLine);
        } else if (line.type === 'del') {
          // For deleted lines, anchor to neighboring newLine so enclosing function is identified
          const prev = hunk.lines[i - 1];
          const next = hunk.lines[i + 1];
          if (prev?.newLine !== null && prev?.newLine !== undefined) {
            touchedNewLines.add(prev.newLine);
          }
          if (next?.newLine !== null && next?.newLine !== undefined) {
            touchedNewLines.add(next.newLine);
          }
        }
      }

      if (touchedNewLines.size === 0 && hunk.newStart > 0) {
        touchedNewLines.add(hunk.newStart);
      }

      const overlapping: SymbolRange[] = [];
      for (const range of node.symbolRanges) {
        let overlaps = false;
        for (const ln of touchedNewLines) {
          if (ln >= range.startLine && ln <= range.endLine) {
            overlaps = true;
            break;
          }
        }
        if (overlaps) {
          overlapping.push(range);
        }
      }

      // Prefer specific methods/functions over outer class if both match the exact lines,
      // while keeping class when it's the only enclosing symbol.
      const specificMethods = overlapping.filter((r) => r.kind === 'method');
      const outerClassesWithMethod = new Set(
        specificMethods.map((m) => m.name.split('.')[0] ?? '')
      );
      for (const r of overlapping) {
        if (r.kind === 'class' && outerClassesWithMethod.has(r.name)) {
          continue;
        }
        matchedSymbols.push(r.name);
      }
    }

    // Also inspect hunk header context (`@@ -10,5 +10,7 @@ export function charge()`)
    const headerContext = hunk.header.replace(/^@@[^@]*@@\s*/, '').trim();
    if (headerContext) {
      const headerSym = extractInlineSymbolFromLine(headerContext, hunk.language);
      if (headerSym) {
        matchedSymbols.push(headerSym);
      }
    }

    // And scan added/deleted declaration lines (catches deleted functions & diffs without fileContents)
    for (const line of hunk.lines) {
      if (line.type === 'context') continue;
      const inlineSym = extractInlineSymbolFromLine(line.content, hunk.language);
      if (inlineSym) {
        matchedSymbols.push(inlineSym);
      }
    }

    return {
      ...hunk,
      symbols: dedupe(matchedSymbols),
    };
  });
}

const RESOLVABLE_EXTS = [
  '',
  '.ts',
  '.tsx',
  '.mts',
  '.cts',
  '.js',
  '.jsx',
  '.mjs',
  '.cjs',
  '.py',
  '.sql',
  '/index.ts',
  '/index.tsx',
  '/index.js',
  '/index.jsx',
  '/__init__.py',
];

function resolveImportToKnownFile(
  fromFile: string,
  specifier: string,
  language: string,
  knownFiles: Set<string>,
  knownFilesList: string[]
): string | null {
  const fromDir = path.posix.dirname(fromFile.replace(/\\/g, '/'));
  const normalizedFromDir = fromDir === '.' ? '' : fromDir;

  // 1. JS/TS relative imports (handle ESM `.js` -> `.ts`/`.tsx` mapping!)
  if (specifier.startsWith('./') || specifier.startsWith('../')) {
    const joined = path.posix.normalize(
      normalizedFromDir ? `${normalizedFromDir}/${specifier}` : specifier
    );
    const stem = joined.replace(/\.(?:[cm]?js|jsx)$/i, '');
    const candidates = [joined, stem];
    for (const base of candidates) {
      for (const ext of RESOLVABLE_EXTS) {
        const candidate = `${base}${ext}`;
        if (knownFiles.has(candidate) && candidate !== fromFile) {
          return candidate;
        }
      }
    }
    return null;
  }

  // 2. Python imports (relative `.ledger`, `..auth.middleware` or absolute `app.billing.ledger`)
  if (language === 'python') {
    if (specifier.startsWith('.')) {
      const dotMatch = specifier.match(/^(\.+)(.*)$/);
      const dots = dotMatch?.[1]?.length ?? 1;
      const remainder = (dotMatch?.[2] ?? '').replace(/\./g, '/');
      let baseDir = normalizedFromDir;
      for (let d = 1; d < dots; d++) {
        baseDir = path.posix.dirname(baseDir);
        if (baseDir === '.') baseDir = '';
      }
      const joined = remainder
        ? path.posix.normalize(baseDir ? `${baseDir}/${remainder}` : remainder)
        : baseDir;
      for (const suffix of ['.py', '/__init__.py']) {
        const candidate = `${joined}${suffix}`;
        if (knownFiles.has(candidate) && candidate !== fromFile) {
          return candidate;
        }
      }
      return null;
    }

    const dottedPath = specifier.replace(/\./g, '/');
    for (const candidate of knownFilesList) {
      if (candidate === fromFile) continue;
      if (
        candidate === `${dottedPath}.py` ||
        candidate === `${dottedPath}/__init__.py` ||
        candidate.endsWith(`/${dottedPath}.py`) ||
        candidate.endsWith(`/${dottedPath}/__init__.py`)
      ) {
        return candidate;
      }
    }
    return null;
  }

  // 3. Alias imports (`@/components/Foo`, `~/lib/bar`)
  if (specifier.startsWith('@/') || specifier.startsWith('~/')) {
    const clean = specifier.slice(2).replace(/\.(?:[cm]?js|jsx)$/i, '');
    for (const candidate of knownFilesList) {
      if (candidate === fromFile) continue;
      const noExt = candidate.replace(/\.(?:tsx?|jsx?|mjs|cjs)$/, '');
      if (
        noExt === clean ||
        noExt.endsWith(`/${clean}`) ||
        noExt.endsWith(`/${clean}/index`)
      ) {
        return candidate;
      }
    }
    return null;
  }

  // 4. Workspace scoped package imports (`@specgate/core`, `@specgate/core/schema`)
  const scopedMatch = specifier.match(/^@[a-z0-9_-]+\/([a-z0-9_-]+)(?:\/(.+))?$/i);
  if (scopedMatch?.[1]) {
    const pkgName = scopedMatch[1];
    const subPath = scopedMatch[2]?.replace(/\.(?:[cm]?js|jsx)$/i, '');
    for (const candidate of knownFilesList) {
      if (candidate === fromFile) continue;
      if (subPath) {
        const noExt = candidate.replace(/\.(?:tsx?|jsx?)$/, '');
        if (
          noExt === `packages/${pkgName}/src/${subPath}` ||
          noExt === `packages/${pkgName}/${subPath}`
        ) {
          return candidate;
        }
      } else if (
        candidate === `packages/${pkgName}/src/index.ts` ||
        candidate === `packages/${pkgName}/index.ts`
      ) {
        return candidate;
      }
    }
  }

  // 5. SQL table references matching migration / schema files
  if (language === 'sql') {
    const tableLower = specifier.toLowerCase().replace(/^public\./, '');
    for (const candidate of knownFilesList) {
      if (candidate === fromFile) continue;
      if (candidate.toLowerCase().includes(tableLower)) {
        return candidate;
      }
    }
  }

  return null;
}

export function buildDependencyGraph(nodes: FileGraphNode[]): Map<string, Set<string>> {
  const graph = new Map<string, Set<string>>();
  const knownFiles = new Set<string>();
  const knownFilesList: string[] = [];

  for (const node of nodes) {
    knownFiles.add(node.filePath);
    knownFilesList.push(node.filePath);
    graph.set(node.filePath, new Set<string>());
  }

  for (const node of nodes) {
    const edges = graph.get(node.filePath);
    if (!edges) continue;

    for (const imp of node.imports) {
      const target = resolveImportToKnownFile(
        node.filePath,
        imp,
        node.language,
        knownFiles,
        knownFilesList
      );
      if (target) {
        edges.add(target);
      }
    }
  }

  return graph;
}
