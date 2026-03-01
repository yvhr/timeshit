import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  loadConfig,
  validateConfig,
  parseCliArgs,
  getDefaultDateRange,
  extractSheetInfo,
  parseColumnRange,
  normalizeDatabaseId,
} from '../src/config.js';
import fs from 'node:fs';

vi.mock('node:fs');

const VALID_YAML = `
notion:
  token: "ntn_test_token"
  database_id: "abc123def456"
  fields:
    title: "Name"
    description: "Description"
    duration: "Duration"
    project: "Project"
  duration_unit: "minutes"

google_sheets:
  service_account_key_path: "./key.json"
  start_row: 10
  columns:
    date: "A:B"
    tasks: "C:F"
    hours: "G"

defaults:
  date_format: "MM/DD/YYYY"
  project: null
`;

describe('loadConfig', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('loads and parses a valid YAML config file', () => {
    vi.mocked(fs.readFileSync).mockReturnValue(VALID_YAML);
    const config = loadConfig('timeshit.yaml');
    expect(config.notion.token).toBe('ntn_test_token');
    expect(config.notion.databaseId).toBe('abc123def456');
    expect(config.notion.fields.title).toBe('Name');
    expect(config.notion.durationUnit).toBe('minutes');
    expect(config.googleSheets.startRow).toBe(10);
    expect(config.googleSheets.columns.date).toBe('A:B');
    expect(config.googleSheets.columns.tasks).toBe('C:F');
    expect(config.googleSheets.columns.hours).toBe('G');
    expect(config.defaults.project).toBeNull();
  });

  it('throws when config file is not found', () => {
    vi.mocked(fs.readFileSync).mockImplementation(() => {
      const err = new Error('ENOENT') as NodeJS.ErrnoException;
      err.code = 'ENOENT';
      throw err;
    });
    expect(() => loadConfig('missing.yaml')).toThrow(/not found/i);
  });

  it('throws on invalid YAML', () => {
    vi.mocked(fs.readFileSync).mockReturnValue('{{invalid yaml');
    expect(() => loadConfig('bad.yaml')).toThrow();
  });

  it('re-throws non-ENOENT errors', () => {
    vi.mocked(fs.readFileSync).mockImplementation(() => {
      throw new Error('EACCES: permission denied');
    });
    expect(() => loadConfig('noperm.yaml')).toThrow(/EACCES/);
  });
});

describe('validateConfig', () => {
  const validRaw = {
    notion: {
      token: 'ntn_test',
      database_id: 'db_123',
      fields: {
        title: 'Name',
        description: 'Description',
        duration: 'Duration',
        project: 'Project',
      },
      duration_unit: 'minutes',
    },
    google_sheets: {
      service_account_key_path: './key.json',
      start_row: 10,
      columns: { date: 'A:B', tasks: 'C:F', hours: 'G' },
    },
    defaults: { date_format: 'MM/DD/YYYY', project: null },
  };

  it('returns AppConfig for valid raw config', () => {
    const config = validateConfig(validRaw);
    expect(config.notion.token).toBe('ntn_test');
    expect(config.notion.databaseId).toBe('db_123');
    expect(config.notion.durationUnit).toBe('minutes');
    expect(config.googleSheets.serviceAccountKeyPath).toBe('./key.json');
    expect(config.googleSheets.startRow).toBe(10);
    expect(config.googleSheets.columns.tasks).toBe('C:F');
  });

  it('throws when config is not an object', () => {
    expect(() => validateConfig(null)).toThrow(/object/i);
    expect(() => validateConfig('string')).toThrow(/object/i);
  });

  it('throws when notion section is missing', () => {
    const raw = { ...validRaw, notion: undefined };
    expect(() => validateConfig(raw)).toThrow(/notion/i);
  });

  it('throws when notion.token is missing', () => {
    const raw = { ...validRaw, notion: { ...validRaw.notion, token: undefined } };
    expect(() => validateConfig(raw)).toThrow(/notion\.token/i);
  });

  it('throws when notion.token is empty string', () => {
    const raw = { ...validRaw, notion: { ...validRaw.notion, token: '' } };
    expect(() => validateConfig(raw)).toThrow(/notion\.token/i);
  });

  it('throws when notion.database_id is missing', () => {
    const raw = { ...validRaw, notion: { ...validRaw.notion, database_id: undefined } };
    expect(() => validateConfig(raw)).toThrow(/notion\.database_id/i);
  });

  it('throws when notion.fields is missing', () => {
    const raw = { ...validRaw, notion: { ...validRaw.notion, fields: undefined } };
    expect(() => validateConfig(raw)).toThrow(/notion\.fields/i);
  });

  it('defaults duration_unit to minutes when missing', () => {
    const raw = { ...validRaw, notion: { ...validRaw.notion, duration_unit: undefined } };
    const config = validateConfig(raw);
    expect(config.notion.durationUnit).toBe('minutes');
  });

  it('throws when duration_unit is invalid', () => {
    const raw = { ...validRaw, notion: { ...validRaw.notion, duration_unit: 'seconds' } };
    expect(() => validateConfig(raw)).toThrow(/duration_unit/i);
  });

  it('accepts "hours" as duration_unit', () => {
    const raw = { ...validRaw, notion: { ...validRaw.notion, duration_unit: 'hours' } };
    const config = validateConfig(raw);
    expect(config.notion.durationUnit).toBe('hours');
  });

  it('throws when google_sheets section is missing', () => {
    const raw = { ...validRaw, google_sheets: undefined };
    expect(() => validateConfig(raw)).toThrow(/google_sheets/i);
  });

  it('throws when google_sheets.start_row is missing', () => {
    const raw = {
      ...validRaw,
      google_sheets: { ...validRaw.google_sheets, start_row: undefined },
    };
    expect(() => validateConfig(raw)).toThrow(/google_sheets\.start_row/i);
  });

  it('throws when google_sheets.start_row is not a positive integer', () => {
    const raw = {
      ...validRaw,
      google_sheets: { ...validRaw.google_sheets, start_row: 0 },
    };
    expect(() => validateConfig(raw)).toThrow(/google_sheets\.start_row/i);
  });

  it('throws when google_sheets.service_account_key_path is missing', () => {
    const raw = {
      ...validRaw,
      google_sheets: { ...validRaw.google_sheets, service_account_key_path: undefined },
    };
    expect(() => validateConfig(raw)).toThrow(/google_sheets\.service_account_key_path/i);
  });

  it('throws when google_sheets.columns is missing', () => {
    const raw = {
      ...validRaw,
      google_sheets: { ...validRaw.google_sheets, columns: undefined },
    };
    expect(() => validateConfig(raw)).toThrow(/google_sheets\.columns/i);
  });

  it('uses sensible defaults when defaults section is missing', () => {
    const raw = { ...validRaw, defaults: undefined };
    const config = validateConfig(raw);
    expect(config.defaults.dateFormat).toBe('MM/DD/YYYY');
    expect(config.defaults.project).toBeNull();
  });

  it('defaults endRow to null when end_row is omitted', () => {
    const config = validateConfig(validRaw);
    expect(config.googleSheets.endRow).toBeNull();
  });

  it('accepts a valid end_row', () => {
    const raw = {
      ...validRaw,
      google_sheets: { ...validRaw.google_sheets, end_row: 45 },
    };
    const config = validateConfig(raw);
    expect(config.googleSheets.endRow).toBe(45);
  });

  it('throws when end_row is not a positive integer', () => {
    const raw = {
      ...validRaw,
      google_sheets: { ...validRaw.google_sheets, end_row: -1 },
    };
    expect(() => validateConfig(raw)).toThrow(/end_row.*positive integer/i);
  });

  it('throws when end_row is a float', () => {
    const raw = {
      ...validRaw,
      google_sheets: { ...validRaw.google_sheets, end_row: 10.5 },
    };
    expect(() => validateConfig(raw)).toThrow(/end_row.*positive integer/i);
  });

  it('throws when end_row is less than or equal to start_row', () => {
    const raw = {
      ...validRaw,
      google_sheets: { ...validRaw.google_sheets, end_row: 10 },
    };
    expect(() => validateConfig(raw)).toThrow(/end_row.*greater.*start_row/i);
  });
});

describe('normalizeDatabaseId', () => {
  it('inserts dashes into 32-char hex string', () => {
    expect(normalizeDatabaseId('5ab2c87d3acf43ab8a7e61bfef4168f8'))
      .toBe('5ab2c87d-3acf-43ab-8a7e-61bfef4168f8');
  });

  it('passes through already-dashed UUID unchanged', () => {
    expect(normalizeDatabaseId('5ab2c87d-3acf-43ab-8a7e-61bfef4168f8'))
      .toBe('5ab2c87d-3acf-43ab-8a7e-61bfef4168f8');
  });

  it('extracts and normalizes ID from Notion URL with workspace', () => {
    expect(normalizeDatabaseId('https://www.notion.so/myworkspace/5ab2c87d3acf43ab8a7e61bfef4168f8?v=abc'))
      .toBe('5ab2c87d-3acf-43ab-8a7e-61bfef4168f8');
  });

  it('extracts and normalizes ID from Notion URL without workspace', () => {
    expect(normalizeDatabaseId('https://www.notion.so/5ab2c87d3acf43ab8a7e61bfef4168f8?v=abc'))
      .toBe('5ab2c87d-3acf-43ab-8a7e-61bfef4168f8');
  });

  it('passes through non-hex string as-is', () => {
    expect(normalizeDatabaseId('some-random-string')).toBe('some-random-string');
  });

  it('trims whitespace', () => {
    expect(normalizeDatabaseId('  5ab2c87d3acf43ab8a7e61bfef4168f8  '))
      .toBe('5ab2c87d-3acf-43ab-8a7e-61bfef4168f8');
  });

  it('handles uppercase hex', () => {
    expect(normalizeDatabaseId('5AB2C87D3ACF43AB8A7E61BFEF4168F8'))
      .toBe('5AB2C87D-3ACF-43AB-8A7E-61BFEF4168F8');
  });
});

describe('extractSheetInfo', () => {
  it('extracts spreadsheet ID and GID from full URL with ?gid= and #gid=', () => {
    const url = 'https://docs.google.com/spreadsheets/d/19u771wg45-g3kUWbVUKNMxOaTX6ASW_aPe45_JBKfIk/edit?gid=2108589912#gid=2108589912';
    const info = extractSheetInfo(url);
    expect(info.spreadsheetId).toBe('19u771wg45-g3kUWbVUKNMxOaTX6ASW_aPe45_JBKfIk');
    expect(info.gid).toBe(2108589912);
  });

  it('extracts spreadsheet ID and GID from URL with only #gid=', () => {
    const url = 'https://docs.google.com/spreadsheets/d/1aBcDeFgHiJkLmNoPqRsTuVwXyZ/edit#gid=42';
    const info = extractSheetInfo(url);
    expect(info.spreadsheetId).toBe('1aBcDeFgHiJkLmNoPqRsTuVwXyZ');
    expect(info.gid).toBe(42);
  });

  it('returns gid: null for URL without GID', () => {
    const url = 'https://docs.google.com/spreadsheets/d/1aBcDeFgHiJkLmNoPqRsTuVwXyZ/edit';
    const info = extractSheetInfo(url);
    expect(info.spreadsheetId).toBe('1aBcDeFgHiJkLmNoPqRsTuVwXyZ');
    expect(info.gid).toBeNull();
  });

  it('returns gid: null for raw spreadsheet ID', () => {
    const info = extractSheetInfo('1aBcDeFgHiJkLmNoPqRsTuVwXyZ');
    expect(info.spreadsheetId).toBe('1aBcDeFgHiJkLmNoPqRsTuVwXyZ');
    expect(info.gid).toBeNull();
  });

  it('throws on invalid URL (no sheet ID found)', () => {
    expect(() => extractSheetInfo('https://example.com/no-sheet')).toThrow(/could not extract/i);
  });

  it('throws on empty string', () => {
    expect(() => extractSheetInfo('')).toThrow(/cannot be empty/i);
  });

  it('trims whitespace from raw IDs', () => {
    const info = extractSheetInfo('  abc123  ');
    expect(info.spreadsheetId).toBe('abc123');
    expect(info.gid).toBeNull();
  });

  it('extracts GID from URL with ?gid= only (no fragment)', () => {
    const url = 'https://docs.google.com/spreadsheets/d/abc123/edit?gid=999';
    const info = extractSheetInfo(url);
    expect(info.spreadsheetId).toBe('abc123');
    expect(info.gid).toBe(999);
  });
});

describe('parseColumnRange', () => {
  it('parses merged range "A:B"', () => {
    const range = parseColumnRange('A:B');
    expect(range).toEqual({ startCol: 0, endCol: 1, startLetter: 'A', endLetter: 'B' });
  });

  it('parses merged range "C:F"', () => {
    const range = parseColumnRange('C:F');
    expect(range).toEqual({ startCol: 2, endCol: 5, startLetter: 'C', endLetter: 'F' });
  });

  it('parses single column "G"', () => {
    const range = parseColumnRange('G');
    expect(range).toEqual({ startCol: 6, endCol: 6, startLetter: 'G', endLetter: 'G' });
  });
});

describe('parseCliArgs', () => {
  it('parses positional sheet ID as first argument', () => {
    const args = parseCliArgs(['sheet_abc'], null);
    expect(args.sheetId).toBe('sheet_abc');
  });

  it('extracts sheet ID from Google Sheets URL', () => {
    const args = parseCliArgs(
      ['https://docs.google.com/spreadsheets/d/mySheetId/edit'],
      null,
    );
    expect(args.sheetId).toBe('mySheetId');
    expect(args.sheetGid).toBeNull();
  });

  it('extracts sheet GID from Google Sheets URL with gid param', () => {
    const args = parseCliArgs(
      ['https://docs.google.com/spreadsheets/d/mySheetId/edit?gid=12345#gid=12345'],
      null,
    );
    expect(args.sheetId).toBe('mySheetId');
    expect(args.sheetGid).toBe(12345);
  });

  it('sets sheetGid to null for raw sheet ID', () => {
    const args = parseCliArgs(['sheet_abc'], null);
    expect(args.sheetGid).toBeNull();
  });

  it('throws when sheet ID is missing and not dry-run', () => {
    expect(() => parseCliArgs([], null)).toThrow(/sheet id is required/i);
  });

  it('allows missing sheet ID in dry-run mode', () => {
    const args = parseCliArgs(['--dry-run'], null);
    expect(args.sheetId).toBe('');
    expect(args.dryRun).toBe(true);
  });

  it('returns defaults for date range when no args provided', () => {
    const args = parseCliArgs(['sheet_abc'], null);
    const { from, to } = getDefaultDateRange();
    expect(args.from.getTime()).toBe(from.getTime());
    expect(args.to.getTime()).toBe(to.getTime());
    expect(args.project).toBeNull();
    expect(args.dryRun).toBe(false);
    expect(args.configPath).toBe('timeshit.yaml');
  });

  it('parses --from and --to dates', () => {
    const args = parseCliArgs(['sheet_abc', '--from', '2026-02-01', '--to', '2026-02-28'], null);
    expect(args.from.getFullYear()).toBe(2026);
    expect(args.from.getMonth()).toBe(1);
    expect(args.from.getDate()).toBe(1);
    expect(args.to.getDate()).toBe(28);
  });

  it('parses --project flag', () => {
    const args = parseCliArgs(['sheet_abc', '--project', 'ClientA'], null);
    expect(args.project).toBe('ClientA');
  });

  it('uses config default project when no --project flag', () => {
    const args = parseCliArgs(['sheet_abc'], 'DefaultClient');
    expect(args.project).toBe('DefaultClient');
  });

  it('--project overrides config default', () => {
    const args = parseCliArgs(['sheet_abc', '--project', 'Override'], 'DefaultClient');
    expect(args.project).toBe('Override');
  });

  it('parses --dry-run flag', () => {
    const args = parseCliArgs(['sheet_abc', '--dry-run'], null);
    expect(args.dryRun).toBe(true);
  });

  it('parses --config flag', () => {
    const args = parseCliArgs(['sheet_abc', '--config', 'custom.yaml'], null);
    expect(args.configPath).toBe('custom.yaml');
  });

  it('parses combined flags', () => {
    const args = parseCliArgs(
      ['sheet_abc', '--from', '2026-03-01', '--to', '2026-03-31', '--project', 'X', '--dry-run'],
      null,
    );
    expect(args.sheetId).toBe('sheet_abc');
    expect(args.from.getMonth()).toBe(2);
    expect(args.to.getDate()).toBe(31);
    expect(args.project).toBe('X');
    expect(args.dryRun).toBe(true);
  });

  it('throws on unexpected positional arguments (e.g. missing -- prefix)', () => {
    expect(() =>
      parseCliArgs(['sheet_abc', '--from', '2026-02-01', 'to', '2026-02-28'], null),
    ).toThrow(/unexpected argument.*to/i);
  });

  it('throws on invalid date format', () => {
    expect(() => parseCliArgs(['sheet_abc', '--from', 'not-a-date'], null)).toThrow(/invalid date/i);
  });

  it('throws when --from is after --to', () => {
    expect(() =>
      parseCliArgs(['sheet_abc', '--from', '2026-03-15', '--to', '2026-03-01'], null),
    ).toThrow(/--from.*after.*--to/i);
  });
});

describe('getDefaultDateRange', () => {
  it('returns first and last day of current month', () => {
    const { from, to } = getDefaultDateRange();
    const now = new Date();
    expect(from.getFullYear()).toBe(now.getFullYear());
    expect(from.getMonth()).toBe(now.getMonth());
    expect(from.getDate()).toBe(1);
    expect(to.getMonth()).toBe(now.getMonth());
    const lastDay = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
    expect(to.getDate()).toBe(lastDay);
  });
});
