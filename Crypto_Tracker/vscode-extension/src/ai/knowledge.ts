/** Port of the crypto parts of `Custom_Agents/agents/knowledge_loader.py`. */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';

const SKILLS = ['crypto-technical-analysis', 'crypto-crash-course', 'volume-price-analysis', 'wyckoff-2-0'];
const FALLBACK = "Documento 'crypto_asset_knowledge.md' non trovato. Utilizza regole generali di prudenza.";

export interface KnowledgeOptions {
  knowledgePath: string;
  workspaceFolders: readonly string[];
  skillsDir?: string;
}

const compress = (text: string): string => text.replace(/\n\s*\n/g, '\n').replace(/\*\*|\*|---/g, '').trim();

const isDirectory = (path: string): boolean => existsSync(path) && statSync(path).isDirectory();

/** Each workspace folder and 4 levels of its parents. */
function find(folders: readonly string[], relative: string): string | undefined {
  for (const folder of folders) {
    let current = folder;
    for (let level = 0; level <= 4; level += 1) {
      const candidate = join(current, relative);
      if (existsSync(candidate)) return candidate;
      current = dirname(current);
    }
  }
  return undefined;
}

function loadWiki(directory: string | undefined): string {
  if (!directory || !isDirectory(directory)) return '';
  return readdirSync(directory)
    .filter((name) => name.endsWith('.md'))
    .sort()
    .map((name) => compress(readFileSync(join(directory, name), 'utf8')))
    .join('\n\n');
}

function loadSkill(skillsDir: string, slug: string): string {
  const file = join(skillsDir, slug, 'SKILL.md');
  if (!existsSync(file)) return '';
  const content = readFileSync(file, 'utf8');
  const match = /^## Core Frameworks[\s\S]*?(?=^## )/m.exec(content);
  return compress(match ? match[0] : content.slice(0, 3000));
}

export function loadKnowledge(options: KnowledgeOptions): string {
  const wiki = options.knowledgePath || find(options.workspaceFolders, 'LLM_Wiki/Trading_Wiki/wiki/crypto_trading');
  let knowledge = loadWiki(wiki);
  const skillsDir = options.skillsDir ?? join(homedir(), '.config', 'opencode', 'skills');
  const skills = SKILLS.map((slug) => loadSkill(skillsDir, slug)).filter(Boolean);
  if (skills.length) knowledge += `\n\n--- FRAMEWORK SKILLS ---\n${skills.join('\n\n')}`;
  if (knowledge) return knowledge;
  const legacy = find(options.workspaceFolders, 'Custom_Agents/agents/knowledge/crypto_asset_knowledge.md');
  return legacy ? readFileSync(legacy, 'utf8') : FALLBACK;
}
