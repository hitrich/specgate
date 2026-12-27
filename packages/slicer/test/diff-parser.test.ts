import { describe, expect, it } from 'vitest';
import {
  detectLanguage,
  isSpecFilePath,
  isTestFilePath,
  parseUnifiedDiff,
} from '../src/diff-parser.js';

describe('parseUnifiedDiff', () => {
  it('handles empty, whitespace, and malformed trailing input without crashing', () => {
    expect(parseUnifiedDiff('')).toEqual({
      files: [],
      hunks: [],
      stats: { filesChanged: 0, additions: 0, deletions: 0, totalHunks: 0 },
    });

    expect(parseUnifiedDiff('   \n\t\n  ')).toEqual({
      files: [],
      hunks: [],
      stats: { filesChanged: 0, additions: 0, deletions: 0, totalHunks: 0 },
    });

    const malformed = [
      'diff --git a/src/app.ts b/src/app.ts',
      '--- a/src/app.ts',
      '+++ b/src/app.ts',
      '@@ -1,2 +1,3 @@',
      ' const a = 1;',
      '+const b = 2;',
      ' export { a };',
      'GARBAGE TRAILING LINE THAT IS NOT A VALID DIFF PREFIX',
      'another stray line',
    ].join('\n');

    const parsed = parseUnifiedDiff(malformed);
    expect(parsed.files).toHaveLength(1);
    expect(parsed.hunks).toHaveLength(1);
    expect(parsed.stats.additions).toBe(1);
    expect(parsed.stats.deletions).toBe(0);
  });

  it('tracks accurate oldLine and newLine across multi-hunk edits and no-newline markers', () => {
    const diff = [
      'diff --git a/backend/app/billing/ledger.py b/backend/app/billing/ledger.py',
      'index 1111111..2222222 100644',
      '--- a/backend/app/billing/ledger.py',
      '+++ b/backend/app/billing/ledger.py',
      '@@ -10,4 +10,5 @@ def record_usage(tenant_id: str, cents: int):',
      '     if cents < 0:',
      '-        raise ValueError("negative")',
      '+        raise ValueError("cents must be non-negative")',
      '+    assert isinstance(cents, int)',
      '     return cents',
      '@@ -40,2 +41,2 @@ def summarize():',
      '     total = 0',
      '-    return total',
      '\\ No newline at end of file',
      '+    return int(total)',
      '\\ No newline at end of file',
    ].join('\n');

    const parsed = parseUnifiedDiff(diff);
    expect(parsed.stats).toEqual({
      filesChanged: 1,
      additions: 3,
      deletions: 2,
      totalHunks: 2,
    });

    const file = parsed.files[0]!;
    expect(file.filePath).toBe('backend/app/billing/ledger.py');
    expect(file.language).toBe('python');
    expect(file.status).toBe('modified');
    expect(file.isTestFile).toBe(false);

    const [h1, h2] = file.hunks;
    expect(h1!.lines).toEqual([
      { type: 'context', content: '    if cents < 0:', oldLine: 10, newLine: 10 },
      { type: 'del', content: '        raise ValueError("negative")', oldLine: 11, newLine: null },
      {
        type: 'add',
        content: '        raise ValueError("cents must be non-negative")',
        oldLine: null,
        newLine: 11,
      },
      { type: 'add', content: '    assert isinstance(cents, int)', oldLine: null, newLine: 12 },
      { type: 'context', content: '    return cents', oldLine: 12, newLine: 13 },
    ]);

    expect(h2!.lines).toEqual([
      { type: 'context', content: '    total = 0', oldLine: 40, newLine: 41 },
      { type: 'del', content: '    return total', oldLine: 41, newLine: null },
      { type: 'add', content: '    return int(total)', oldLine: null, newLine: 42 },
    ]);
  });

  it('handles added files, deleted files, renames, binary files, spaces, and C-quoted UTF-8 paths', () => {
    const diff = [
      // 1. New file with spaces (unquoted)
      'diff --git a/src/billing utils/new helper.ts b/src/billing utils/new helper.ts',
      'new file mode 100644',
      '--- /dev/null',
      '+++ b/src/billing utils/new helper.ts',
      '@@ -0,0 +1,2 @@',
      '+export const RATE = 100;',
      '+export const CURRENCY = "USD";',
      // 2. Deleted file
      'diff --git a/src/legacy/old.js b/src/legacy/old.js',
      'deleted file mode 100644',
      '--- a/src/legacy/old.js',
      '+++ /dev/null',
      '@@ -1,2 +0,0 @@',
      '-export function legacy() {}',
      '-export const X = 1;',
      // 3. Renamed file with edit
      'diff --git a/src/old_name.ts b/src/new_name.ts',
      'similarity index 82%',
      'rename from src/old_name.ts',
      'rename to src/new_name.ts',
      '--- a/src/old_name.ts',
      '+++ b/src/new_name.ts',
      '@@ -1 +1 @@',
      '-export const v = 1;',
      '+export const v = 2;',
      // 4. Quoted UTF-8 + escaped quote path (`docs/café "spec".md`)
      'diff --git "a/docs/caf\\303\\251 \\"spec\\".md" "b/docs/caf\\303\\251 \\"spec\\".md"',
      '--- "a/docs/caf\\303\\251 \\"spec\\".md"',
      '+++ "b/docs/caf\\303\\251 \\"spec\\".md"',
      '@@ -1 +1,2 @@',
      ' # Notes',
      '+Updated',
      // 5. Binary file notice
      'diff --git a/assets/logo.png b/assets/logo.png',
      'new file mode 100644',
      'Binary files /dev/null and b/assets/logo.png differ',
      // 6. GIT binary patch block
      'diff --git a/assets/icon.bin b/assets/icon.bin',
      'GIT binary patch',
      'literal 4',
      'LcmZQzU|<0R002M$',
      '',
      // 7. Pure 100% rename (zero hunks)
      'diff --git a/migrations/001.sql b/migrations/001_init.sql',
      'similarity index 100%',
      'rename from migrations/001.sql',
      'rename to migrations/001_init.sql',
    ].join('\n');

    const parsed = parseUnifiedDiff(diff);
    expect(parsed.files).toHaveLength(7);

    const added = parsed.files[0]!;
    expect(added.filePath).toBe('src/billing utils/new helper.ts');
    expect(added.status).toBe('added');
    expect(added.additions).toBe(2);

    const deleted = parsed.files[1]!;
    expect(deleted.filePath).toBe('src/legacy/old.js');
    expect(deleted.status).toBe('deleted');
    expect(deleted.deletions).toBe(2);

    const renamed = parsed.files[2]!;
    expect(renamed.filePath).toBe('src/new_name.ts');
    expect(renamed.status).toBe('renamed');
    expect(renamed.hunks[0]?.oldFilePath).toBe('src/old_name.ts');

    const quoted = parsed.files[3]!;
    expect(quoted.filePath).toBe('docs/café "spec".md');
    expect(quoted.language).toBe('markdown');

    const binNotice = parsed.files[4]!;
    expect(binNotice.filePath).toBe('assets/logo.png');
    expect(binNotice.status).toBe('added');
    expect(binNotice.hunks).toHaveLength(0);

    const binPatch = parsed.files[5]!;
    expect(binPatch.filePath).toBe('assets/icon.bin');
    expect(binPatch.hunks).toHaveLength(0);

    const pureRename = parsed.files[6]!;
    expect(pureRename.filePath).toBe('migrations/001_init.sql');
    expect(pureRename.status).toBe('renamed');
    expect(pureRename.language).toBe('sql');
    expect(pureRename.hunks).toHaveLength(0);
  });

  it('classifies languages, test files, and spec files accurately', () => {
    expect(detectLanguage('src/App.tsx')).toBe('tsx');
    expect(detectLanguage('src/api.ts')).toBe('typescript');
    expect(detectLanguage('src/legacy.jsx')).toBe('jsx');
    expect(detectLanguage('scripts/run.mjs')).toBe('javascript');
    expect(detectLanguage('backend/main.py')).toBe('python');
    expect(detectLanguage('db/001.sql')).toBe('sql');
    expect(detectLanguage('cmd/server.go')).toBe('go');
    expect(detectLanguage('src/lib.rs')).toBe('rust');
    expect(detectLanguage('SPEC.md')).toBe('markdown');
    expect(detectLanguage('package.json')).toBe('json');
    expect(detectLanguage('.github/workflows/ci.yml')).toBe('yaml');
    expect(detectLanguage('Dockerfile')).toBe('dockerfile');

    expect(isTestFilePath('tests/billing.spec.ts')).toBe(true);
    expect(isSpecFilePath('tests/billing.spec.ts')).toBe(false);

    expect(isTestFilePath('backend/tests/test_ledger.py')).toBe(true);
    expect(isTestFilePath('packages/core/src/schema.ts')).toBe(false);

    expect(isSpecFilePath('SPEC.md')).toBe(true);
    expect(isTestFilePath('SPEC.md')).toBe(false);
    expect(isSpecFilePath('specs/billing-v2.md')).toBe(true);
  });

  it('parses hunks whose very first line starts with "--- " (deleted SQL comment) or "+++ " (added ++ line)', () => {
    const diff = [
      'diff --git a/migrations/001.sql b/migrations/001.sql',
      'index 1111111..2222222 100644',
      '--- a/migrations/001.sql',
      '+++ b/migrations/001.sql',
      '@@ -1,3 +1,3 @@',
      '--- old sql comment header',
      '+-- new sql comment header',
      ' SELECT 1;',
      ' SELECT 2;',
      'diff --git a/docs/notes.md b/docs/notes.md',
      'new file mode 100644',
      '--- /dev/null',
      '+++ b/docs/notes.md',
      '@@ -0,0 +1,2 @@',
      '+++ plus-prefixed heading line',
      '+body line',
    ].join('\n');

    const parsed = parseUnifiedDiff(diff);
    expect(parsed.files).toHaveLength(2);
    expect(parsed.hunks).toHaveLength(2);

    const sqlFile = parsed.files[0]!;
    expect(sqlFile.filePath).toBe('migrations/001.sql');
    expect(sqlFile.hunks).toHaveLength(1);
    expect(sqlFile.hunks[0]!.deletions).toBe(1);
    expect(sqlFile.hunks[0]!.additions).toBe(1);
    expect(sqlFile.hunks[0]!.lines[0]).toEqual({
      type: 'del',
      content: '-- old sql comment header',
      oldLine: 1,
      newLine: null,
    });
    expect(sqlFile.hunks[0]!.lines[1]).toEqual({
      type: 'add',
      content: '-- new sql comment header',
      oldLine: null,
      newLine: 1,
    });

    const mdFile = parsed.files[1]!;
    expect(mdFile.filePath).toBe('docs/notes.md');
    expect(mdFile.status).toBe('added');
    expect(mdFile.hunks).toHaveLength(1);
    expect(mdFile.hunks[0]!.additions).toBe(2);
    expect(mdFile.hunks[0]!.lines[0]).toEqual({
      type: 'add',
      content: '++ plus-prefixed heading line',
      oldLine: null,
      newLine: 1,
    });
  });

  it('handles bare multi-file unified diffs without diff --git headers after completed hunks', () => {
    const bareDiff = [
      '--- a/first.sql',
      '+++ b/first.sql',
      '@@ -1,2 +1,2 @@',
      '--- first header',
      '+-- updated header',
      ' SELECT 1;',
      '--- a/second.ts',
      '+++ b/second.ts',
      '@@ -1,1 +1,1 @@',
      '-export const a = 1;',
      '+export const a = 2;',
    ].join('\n');

    const parsed = parseUnifiedDiff(bareDiff);
    expect(parsed.files.map((f) => f.filePath)).toEqual(['first.sql', 'second.ts']);
    expect(parsed.hunks).toHaveLength(2);
    expect(parsed.hunks[0]!.lines[0]?.content).toBe('-- first header');
    expect(parsed.hunks[1]!.lines[0]?.content).toBe('export const a = 1;');
  });
});
