#!/usr/bin/env node
/**
 * One-time migration script: embed wiki markdown content into music-seed-data.json.
 *
 * For each entity in music-seed-data.json, this script:
 * 1. Looks for a matching wiki file: `knowledge-graph/wiki/{id} - {title}.md`
 * 2. Reads the markdown content
 * 3. Strips the leading `# Title` heading (matching wikiLoader.js logic)
 * 4. Injects it as a `wiki_content` field on the entity
 *
 * Usage:
 *   node scripts/embed-wiki-content.mjs
 *   node scripts/embed-wiki-content.mjs --dry-run
 */

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');

const WIKI_DIR = path.join(ROOT, 'knowledge-graph', 'wiki');
const DATA_FILE = path.join(ROOT, 'knowledge-graph', 'music-seed-data.json');
const DRY_RUN = process.argv.includes('--dry-run');

function stripLeadingHeading(content) {
  const lines = content.split('\n');
  if (lines.length > 0 && lines[0].startsWith('# ')) {
    let startIndex = 1;
    while (startIndex < lines.length && lines[startIndex].trim() === '') {
      startIndex++;
    }
    return lines.slice(startIndex).join('\n');
  }
  return content;
}

function main() {
  console.log('=== Wiki Content Embedding Script ===');
  console.log(`Wiki directory: ${WIKI_DIR}`);
  console.log(`Data file: ${DATA_FILE}`);
  console.log(`Mode: ${DRY_RUN ? 'DRY RUN' : 'LIVE'}`);
  console.log('');

  if (!fs.existsSync(DATA_FILE)) {
    console.error('ERROR: music-seed-data.json not found');
    process.exit(1);
  }

  if (!fs.existsSync(WIKI_DIR)) {
    console.error('ERROR: wiki directory not found');
    process.exit(1);
  }

  const data = JSON.parse(fs.readFileSync(DATA_FILE, 'utf-8'));
  const entities = data.nuggets || data.entities || [];

  // Build a map of wiki files by numeric ID prefix
  const wikiFiles = fs.readdirSync(WIKI_DIR).filter(f => f.endsWith('.md'));
  const wikiById = new Map();

  for (const filename of wikiFiles) {
    const match = filename.match(/^(\d+)\s*-\s*/);
    if (match) {
      wikiById.set(parseInt(match[1], 10), filename);
    }
  }

  console.log(`Found ${entities.length} entities and ${wikiById.size} wiki files`);
  console.log('');

  let matched = 0;
  let missing = 0;
  let orphaned = 0;
  const matchedIds = new Set();

  for (const entity of entities) {
    const id = entity.id;
    const title = entity.title || 'Unknown';
    const wikiFilename = wikiById.get(id);

    if (!wikiFilename) {
      console.log(`  MISS: Entity ${id} "${title}" — no wiki file found`);
      entity.wiki_content = '';
      missing++;
      continue;
    }

    matchedIds.add(id);
    const filePath = path.join(WIKI_DIR, wikiFilename);
    const rawContent = fs.readFileSync(filePath, 'utf-8');
    const content = stripLeadingHeading(rawContent).trim();

    entity.wiki_content = content;
    matched++;
    console.log(`  OK:   Entity ${id} "${title}" — ${content.length} chars from ${wikiFilename}`);
  }

  // Check for orphaned wiki files
  for (const [wikiId, filename] of wikiById.entries()) {
    if (!matchedIds.has(wikiId)) {
      console.log(`  ORPHAN: Wiki file ${filename} — no matching entity`);
      orphaned++;
    }
  }

  console.log('');
  console.log(`Summary: ${matched} matched, ${missing} missing, ${orphaned} orphaned`);

  if (DRY_RUN) {
    console.log('\nDry run — no files modified.');
    return;
  }

  // Write back with the wiki_content fields added
  fs.writeFileSync(DATA_FILE, JSON.stringify(data, null, 2) + '\n', 'utf-8');
  console.log(`\nWritten updated data to ${DATA_FILE}`);
}

main();
