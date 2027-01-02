import { describe, expect, it } from 'vitest';
// @ts-expect-error: a plain script without types
import { badFiles, changelogSection, CHECKS, hasSecret } from '../scripts/release.mjs';
import pkg from '../package.json';

describe('release gate', () => {
  it('runs all the checks of package.json', () => {
    const wanted = Object.keys(pkg.scripts).filter((name) => /^(typecheck|test|smoke:)/.test(name));
    expect([...CHECKS].sort()).toEqual(wanted.sort());
  });

  it('refuses private, source and missing files', () => {
    const bad = ['extension/.env', 'extension/.mcp.json', 'extension/.claude/settings.json', 'extension/src/a.ts', 'extension/My_Portfolio.csv', 'extension/Portfolio/web/state.json'];
    const problems: string[] = badFiles(bad);
    for (const name of bad) expect(problems).toContain(`file vietato ${name}`);
    expect(problems).toContain('manca extension/dist/extension.js');
    expect(badFiles(['extension/package.json'])).not.toContain('file vietato extension/package.json');
  });

  it('finds a real-looking secret and not a short placeholder', () => {
    expect(hasSecret(`token ghp_${'a'.repeat(36)}`)).toBe(true);
    expect(hasSecret('placeholder: github_pat_…')).toBe(false);
  });

  it('takes the notes of the first changelog section only', () => {
    const text = '# Changelog\n\n## 2.0.0\n\n- new\n\n## 1.0.0\n\n- old\n';
    expect(changelogSection(text, '2.0.0')).toBe('- new');
    expect(changelogSection(text, '1.0.0')).toBeNull();
  });
});
