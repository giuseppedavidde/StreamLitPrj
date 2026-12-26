import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { SECRETS } from '../src/cloud/refresh';

const text = readFileSync(join(__dirname, '..', 'cloud', 'portfolio-refresh.yml'), 'utf8');

describe('workflow template', () => {
  it('pins each action and the program, without install scripts', () => {
    const uses = text.split('\n').filter((line) => line.includes('uses:'));
    expect(uses.length).toBeGreaterThan(0);
    for (const line of uses) expect(line).toMatch(/uses: [\w./-]+@[0-9a-f]{40}( |$)/);
    expect(text.split('__TOOL_SHA__')).toHaveLength(2);
    expect(text).toContain('--ignore-scripts');
  });

  it('has one write permission', () => {
    expect(text.match(/: write\b/g)).toHaveLength(1);
    expect(text).toContain('contents: write');
    expect(text).not.toContain('write-all');
  });

  it('gives the secrets only to the refresh step', () => {
    const start = text.indexOf('- name: Refresh\n');
    const end = text.indexOf('- name:', start + 1);
    expect(start).toBeGreaterThan(0);
    const outside = text.slice(0, start) + text.slice(end);
    expect(outside).not.toContain('secrets.');
    const names = [...text.slice(start, end).matchAll(/secrets\.(\w+)/g)].map((match) => match[1]!);
    expect(names.sort()).toEqual(Object.values(SECRETS).flatMap((item) => Object.values(item)).sort());
  });
});
