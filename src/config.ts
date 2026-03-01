import fs from 'node:fs';
import { parse as parseYaml } from 'yaml';
import type { AppConfig, CliArgs, ColumnRange, SheetIdInfo } from './types.js';

function insertDashes(hex: string): string {
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export function normalizeDatabaseId(input: string): string {
  const trimmed = input.trim();

  // Extract from Notion URL: https://www.notion.so/workspace/HEXID?v=...
  const urlMatch = /notion\.so\/(?:[^/]+\/)?([a-f0-9]{32})/i.exec(trimmed);
  if (urlMatch) {
    return insertDashes(urlMatch[1]!);
  }

  // Already has dashes (standard UUID)
  if (/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(trimmed)) {
    return trimmed;
  }

  // Compact 32-char hex — insert dashes
  if (/^[a-f0-9]{32}$/i.test(trimmed)) {
    return insertDashes(trimmed);
  }

  return trimmed;
}

export function loadConfig(path: string): AppConfig {
  let content: string;
  try {
    content = fs.readFileSync(path, 'utf-8');
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
      throw new Error(`Config file not found: ${path}`);
    }
    throw err;
  }
  const raw = parseYaml(content) as unknown;
  return validateConfig(raw);
}

export function validateConfig(raw: unknown): AppConfig {
  const errors: string[] = [];
  const obj = raw as Record<string, unknown> | null;

  if (!obj || typeof obj !== 'object') {
    throw new Error('Config must be a YAML object');
  }

  // Notion section
  if (!obj.notion || typeof obj.notion !== 'object') {
    errors.push('notion section is required');
  } else {
    const notion = obj.notion as Record<string, unknown>;
    if (!notion.token || typeof notion.token !== 'string') {
      errors.push('notion.token is required');
    }
    if (!notion.database_id || typeof notion.database_id !== 'string') {
      errors.push('notion.database_id is required');
    }
    if (!notion.fields || typeof notion.fields !== 'object') {
      errors.push('notion.fields mapping is required');
    }
    if (notion.duration_unit !== undefined &&
        notion.duration_unit !== 'minutes' &&
        notion.duration_unit !== 'hours') {
      errors.push('notion.duration_unit must be "minutes" or "hours"');
    }
  }

  // Google Sheets section
  if (!obj.google_sheets || typeof obj.google_sheets !== 'object') {
    errors.push('google_sheets section is required');
  } else {
    const sheets = obj.google_sheets as Record<string, unknown>;
    if (!sheets.service_account_key_path || typeof sheets.service_account_key_path !== 'string') {
      errors.push('google_sheets.service_account_key_path is required');
    }
    if (
      typeof sheets.start_row !== 'number' ||
      !Number.isInteger(sheets.start_row) ||
      sheets.start_row < 1
    ) {
      errors.push('google_sheets.start_row must be a positive integer');
    }
    if (sheets.end_row !== undefined && sheets.end_row !== null) {
      if (
        typeof sheets.end_row !== 'number' ||
        !Number.isInteger(sheets.end_row) ||
        sheets.end_row < 1
      ) {
        errors.push('google_sheets.end_row must be a positive integer');
      } else if (
        typeof sheets.start_row === 'number' &&
        sheets.end_row <= (sheets.start_row as number)
      ) {
        errors.push('google_sheets.end_row must be greater than start_row');
      }
    }
    if (!sheets.columns || typeof sheets.columns !== 'object') {
      errors.push('google_sheets.columns mapping is required');
    }
  }

  if (errors.length > 0) {
    throw new Error(`Invalid config:\n  - ${errors.join('\n  - ')}`);
  }

  const notion = obj.notion as Record<string, unknown>;
  const fields = notion.fields as Record<string, string>;
  const sheets = obj.google_sheets as Record<string, unknown>;
  const columns = sheets.columns as Record<string, string>;
  const defaults = (obj.defaults ?? {}) as Record<string, unknown>;

  const durationUnit = (notion.duration_unit as string) ?? 'minutes';

  return Object.freeze({
    notion: Object.freeze({
      token: notion.token as string,
      databaseId: normalizeDatabaseId(notion.database_id as string),
      fields: Object.freeze({
        title: fields.title ?? 'Name',
        description: fields.description ?? 'Description',
        duration: fields.duration ?? 'Duration',
        project: fields.project ?? 'Project',
      }),
      durationUnit: durationUnit as 'minutes' | 'hours',
    }),
    googleSheets: Object.freeze({
      serviceAccountKeyPath: sheets.service_account_key_path as string,
      startRow: sheets.start_row as number,
      endRow: (sheets.end_row as number) ?? null,
      columns: Object.freeze({
        date: columns.date ?? 'A:B',
        tasks: columns.tasks ?? 'C:F',
        hours: columns.hours ?? 'G',
      }),
    }),
    defaults: Object.freeze({
      dateFormat: (defaults.date_format as string) ?? 'MM/DD/YYYY',
      project: (defaults.project as string) ?? null,
    }),
  });
}

const SHEET_URL_REGEX = /\/spreadsheets\/d\/([a-zA-Z0-9_-]+)/;
const GID_REGEX = /[?&#]gid=(\d+)/;

export function extractSheetInfo(input: string): SheetIdInfo {
  if (input.trim().length === 0) {
    throw new Error('Sheet ID cannot be empty');
  }
  if (input.startsWith('http')) {
    const idMatch = SHEET_URL_REGEX.exec(input);
    if (!idMatch?.[1]) {
      throw new Error(`Could not extract sheet ID from URL: ${input}`);
    }
    const gidMatch = GID_REGEX.exec(input);
    return Object.freeze({
      spreadsheetId: idMatch[1],
      gid: gidMatch?.[1] ? Number(gidMatch[1]) : null,
    });
  }
  return Object.freeze({ spreadsheetId: input.trim(), gid: null });
}

export function parseColumnRange(range: string): ColumnRange {
  const parts = range.split(':');
  const startLetter = parts[0]!.toUpperCase();
  const endLetter = (parts[1] ?? parts[0]!).toUpperCase();
  return Object.freeze({
    startCol: startLetter.charCodeAt(0) - 65,
    endCol: endLetter.charCodeAt(0) - 65,
    startLetter,
    endLetter,
  });
}

const DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;

function parseDate(value: string, flag: string): Date {
  if (!DATE_REGEX.test(value)) {
    throw new Error(`Invalid date for ${flag}: "${value}" (expected YYYY-MM-DD)`);
  }
  const [year, month, day] = value.split('-').map(Number) as [number, number, number];
  const date = new Date(year, month - 1, day);
  if (isNaN(date.getTime())) {
    throw new Error(`Invalid date for ${flag}: "${value}"`);
  }
  return date;
}

export function getDefaultDateRange(): { readonly from: Date; readonly to: Date } {
  const now = new Date();
  const from = new Date(now.getFullYear(), now.getMonth(), 1);
  const to = new Date(now.getFullYear(), now.getMonth() + 1, 0);
  return Object.freeze({ from, to });
}

export function parseCliArgs(argv: string[], defaultProject: string | null): CliArgs {
  let from: Date | null = null;
  let to: Date | null = null;
  let project: string | null = null;
  let projectSet = false;
  let dryRun = false;
  let configPath = 'timeshit.yaml';
  const positional: string[] = [];

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    switch (arg) {
      case '--from':
        from = parseDate(argv[++i] ?? '', '--from');
        break;
      case '--to':
        to = parseDate(argv[++i] ?? '', '--to');
        break;
      case '--project':
        project = argv[++i] ?? '';
        projectSet = true;
        break;
      case '--dry-run':
        dryRun = true;
        break;
      case '--config':
        configPath = argv[++i] ?? 'timeshit.yaml';
        break;
      default:
        if (!arg.startsWith('--')) {
          positional.push(arg);
        }
        break;
    }
  }

  const sheetIdRaw = positional[0];
  if (!sheetIdRaw && !dryRun) {
    throw new Error(
      'Sheet ID is required as the first argument.\n' +
      'Usage: npx tsx src/index.ts <sheet-id-or-url> [options]\n' +
      '       npx tsx src/index.ts --dry-run [options]',
    );
  }
  if (positional.length > 1) {
    const unexpected = positional.slice(1).join(', ');
    throw new Error(
      `Unexpected argument(s): ${unexpected}\nDid you mean --${positional[1]}?`,
    );
  }
  const sheetInfo = sheetIdRaw ? extractSheetInfo(sheetIdRaw) : { spreadsheetId: '', gid: null };

  const range = getDefaultDateRange();
  const resolvedFrom = from ?? range.from;
  const resolvedTo = to ?? range.to;

  if (resolvedFrom > resolvedTo) {
    throw new Error('--from date is after --to date');
  }

  return Object.freeze({
    sheetId: sheetInfo.spreadsheetId,
    sheetGid: sheetInfo.gid,
    from: resolvedFrom,
    to: resolvedTo,
    project: projectSet ? project : defaultProject,
    dryRun,
    configPath,
  });
}
