import { readdirSync } from 'node:fs';
import { loadCase, type CaseFile } from './engine.js';

const dir = new URL('../cases/', import.meta.url);

export function listCaseFiles(): string[] {
  return readdirSync(dir).filter((f) => f.endsWith('.json')).sort();
}

/** Whole days since 1970-01-01 for the calendar date in America/Los_Angeles. */
export function dayIndex(d: Date = new Date()): number {
  const p = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Los_Angeles', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
  const [y, m, day] = p.split('-').map(Number) as [number, number, number];
  return Math.floor(Date.UTC(y, m - 1, day) / 86_400_000);
}

export function caseFileForDate(files: string[], d: Date = new Date()): string {
  if (!files.length) throw new Error('no cases');
  return files[dayIndex(d) % files.length]!;
}

/** CASE_ID (a case id or file name) overrides the daily pick; an unknown id falls back to the daily pick. */
export function loadTodaysCase(env: NodeJS.ProcessEnv = process.env, d: Date = new Date()): CaseFile {
  const files = listCaseFiles();
  const want = (env.CASE_ID ?? '').trim().toLowerCase().replace(/\.json$/, '');
  const file = files.find((f) => f.replace(/\.json$/, '') === want) ?? caseFileForDate(files, d);
  return loadCase(file);
}
