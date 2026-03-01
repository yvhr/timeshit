import { describe, it, expect, vi, beforeEach } from 'vitest';

const mockLoadConfig = vi.fn();
const mockParseCliArgs = vi.fn();
const mockCreateNotionClient = vi.fn();
const mockResolveDatabaseId = vi.fn();
const mockQueryWorkEntries = vi.fn();
const mockCreateSheetsClient = vi.fn();
const mockWorkEntriesToSheetRows = vi.fn();
const mockGetSheetInfo = vi.fn();
const mockFindEndRow = vi.fn();
const mockEnsureSpace = vi.fn();
const mockMergeCellsForRows = vi.fn();
const mockWriteRows = vi.fn();

vi.mock('../src/config.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/config.js')>();
  return {
    ...actual,
    loadConfig: (...args: unknown[]) => mockLoadConfig(...args),
    parseCliArgs: (...args: unknown[]) => mockParseCliArgs(...args),
  };
});

vi.mock('../src/notion.js', () => ({
  createNotionClient: (...args: unknown[]) => mockCreateNotionClient(...args),
  resolveDatabaseId: (...args: unknown[]) => mockResolveDatabaseId(...args),
  queryWorkEntries: (...args: unknown[]) => mockQueryWorkEntries(...args),
}));

vi.mock('../src/sheets.js', () => ({
  createSheetsClient: (...args: unknown[]) => mockCreateSheetsClient(...args),
  workEntriesToSheetRows: (...args: unknown[]) => mockWorkEntriesToSheetRows(...args),
  getSheetInfo: (...args: unknown[]) => mockGetSheetInfo(...args),
  findEndRow: (...args: unknown[]) => mockFindEndRow(...args),
  ensureSpace: (...args: unknown[]) => mockEnsureSpace(...args),
  mergeCellsForRows: (...args: unknown[]) => mockMergeCellsForRows(...args),
  writeRows: (...args: unknown[]) => mockWriteRows(...args),
}));

import { main } from '../src/index.js';

const COLUMNS = { date: 'A:B', tasks: 'C:F', hours: 'G' };

const VALID_CONFIG = {
  notion: {
    token: 'ntn_test',
    databaseId: 'db_123',
    fields: { title: 'Name', description: 'Description', duration: 'Duration', project: 'Project' },
    durationUnit: 'minutes',
  },
  googleSheets: {
    serviceAccountKeyPath: './key.json',
    startRow: 10,
    endRow: null,
    columns: COLUMNS,
  },
  defaults: { dateFormat: 'MM/DD/YYYY', project: null },
};

const VALID_ARGS = {
  sheetId: 'sheet_123',
  sheetGid: null as number | null,
  from: new Date(2026, 1, 1),
  to: new Date(2026, 1, 28),
  project: null,
  dryRun: false,
  configPath: 'timeshit.yaml',
};

const SAMPLE_ENTRIES = [
  { date: new Date(2026, 1, 15), title: 'Fix login', description: 'Auth timeout', durationMinutes: 45, project: 'X' },
  { date: new Date(2026, 1, 16), title: 'Add tests', description: '', durationMinutes: 30, project: null },
];

const SAMPLE_ROWS = [
  { date: '02/15/2026', tasks: 'Fix login\nAuth timeout', hours: 0.75 },
  { date: '02/16/2026', tasks: 'Add tests', hours: 0.5 },
];

describe('main', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockLoadConfig.mockReturnValue(VALID_CONFIG);
    mockParseCliArgs.mockReturnValue(VALID_ARGS);
    mockCreateNotionClient.mockReturnValue({});
    mockResolveDatabaseId.mockResolvedValue('db_123');
    mockQueryWorkEntries.mockResolvedValue(SAMPLE_ENTRIES);
    mockCreateSheetsClient.mockResolvedValue({});
    mockWorkEntriesToSheetRows.mockReturnValue(SAMPLE_ROWS);
    mockGetSheetInfo.mockResolvedValue({ gid: 0, title: 'Sheet1' });
    mockFindEndRow.mockResolvedValue(null);
    mockEnsureSpace.mockResolvedValue(undefined);
    mockMergeCellsForRows.mockResolvedValue(undefined);
    mockWriteRows.mockResolvedValue(2);
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  it('runs full sync flow: query → write → merge', async () => {
    const result = await main([]);

    expect(mockLoadConfig).toHaveBeenCalledWith('timeshit.yaml');
    expect(mockCreateNotionClient).toHaveBeenCalledWith('ntn_test');
    expect(mockQueryWorkEntries).toHaveBeenCalled();
    expect(mockCreateSheetsClient).toHaveBeenCalledWith('./key.json');
    expect(mockGetSheetInfo).toHaveBeenCalled();
    expect(mockWriteRows).toHaveBeenCalled();
    expect(mockMergeCellsForRows).toHaveBeenCalled();
    expect(result).toEqual({
      entriesCount: 2,
      totalMinutes: 75,
      totalHours: 1.25,
      rowsWritten: 2,
    });
  });

  it('writes starting at config startRow', async () => {
    await main([]);

    // writeRows receives startRow=10 from config
    const writeCall = mockWriteRows.mock.calls[0]!;
    expect(writeCall[3]).toBe(10); // startRow arg
  });

  it('passes sheetId and sheetTitle to sheets functions', async () => {
    mockGetSheetInfo.mockResolvedValue({ gid: 42, title: 'Feb 2026' });

    await main([]);

    // writeRows receives sheetTitle
    const writeCall = mockWriteRows.mock.calls[0]!;
    expect(writeCall[1]).toBe('sheet_123'); // spreadsheetId
    expect(writeCall[5]).toBe('Feb 2026');  // sheetTitle
  });

  it('converts entries with correct durationUnit', async () => {
    await main([]);

    expect(mockWorkEntriesToSheetRows).toHaveBeenCalledWith(SAMPLE_ENTRIES, 'minutes');
  });

  it('prints summary after sync', async () => {
    await main([]);

    const logCalls = (console.log as ReturnType<typeof vi.fn>).mock.calls
      .map((c) => c[0] as string)
      .join('\n');
    expect(logCalls).toMatch(/2 entries/);
  });

  it('in dry-run mode with sheet ID, validates Sheets but does not write', async () => {
    mockParseCliArgs.mockReturnValue({ ...VALID_ARGS, dryRun: true });

    const result = await main(['--dry-run']);

    expect(mockCreateSheetsClient).toHaveBeenCalledWith('./key.json');
    expect(mockGetSheetInfo).toHaveBeenCalled();
    expect(mockWriteRows).not.toHaveBeenCalled();
    expect(mockMergeCellsForRows).not.toHaveBeenCalled();
    expect(result).toBeNull();
  });

  it('in dry-run mode without sheet ID, skips Sheets validation', async () => {
    mockParseCliArgs.mockReturnValue({ ...VALID_ARGS, sheetId: '', dryRun: true });

    const result = await main(['--dry-run']);

    expect(mockCreateSheetsClient).not.toHaveBeenCalled();
    expect(result).toBeNull();
  });

  it('dry-run shows description truncated and hours', async () => {
    mockParseCliArgs.mockReturnValue({ ...VALID_ARGS, dryRun: true });

    await main(['--dry-run']);

    const logCalls = (console.log as ReturnType<typeof vi.fn>).mock.calls
      .map((c) => c[0] as string)
      .join('\n');
    expect(logCalls).toMatch(/Fix login/);
    expect(logCalls).toMatch(/Auth timeout/);
    expect(logCalls).toMatch(/0\.75h/);
    // Entry without description should not have " — "
    expect(logCalls).toMatch(/Add tests\s+\(0\.5h\)/);
  });

  it('dry-run truncates long descriptions with ellipsis', async () => {
    const longDesc = 'A'.repeat(60);
    mockQueryWorkEntries.mockResolvedValue([
      { date: new Date(2026, 1, 15), title: 'Task', description: longDesc, durationMinutes: 60, project: null },
    ]);
    mockParseCliArgs.mockReturnValue({ ...VALID_ARGS, dryRun: true });

    await main(['--dry-run']);

    const logCalls = (console.log as ReturnType<typeof vi.fn>).mock.calls
      .map((c) => c[0] as string)
      .join('\n');
    expect(logCalls).toContain('A'.repeat(50) + '...');
    expect(logCalls).not.toContain('A'.repeat(51));
  });

  it('dry-run shows Sheets connection verified message', async () => {
    mockParseCliArgs.mockReturnValue({ ...VALID_ARGS, dryRun: true });
    await main(['--dry-run']);

    const logCalls = (console.log as ReturnType<typeof vi.fn>).mock.calls
      .map((c) => c[0] as string)
      .join('\n');
    expect(logCalls).toMatch(/sheets.*verified/i);
  });

  it('warns and returns null when zero entries found', async () => {
    mockQueryWorkEntries.mockResolvedValue([]);

    const result = await main([]);

    expect(console.warn).toHaveBeenCalled();
    expect(mockCreateSheetsClient).not.toHaveBeenCalled();
    expect(result).toBeNull();
  });

  it('throws when config file is not found', async () => {
    mockLoadConfig.mockImplementation(() => {
      throw new Error('Config file not found: timeshit.yaml');
    });

    await expect(main([])).rejects.toThrow(/config file not found/i);
  });

  it('throws on Notion auth failure', async () => {
    mockQueryWorkEntries.mockRejectedValue(new Error('Unauthorized'));

    await expect(main([])).rejects.toThrow(/unauthorized/i);
  });

  it('throws on Sheets auth failure', async () => {
    mockCreateSheetsClient.mockRejectedValue(new Error('Invalid credentials'));

    await expect(main([])).rejects.toThrow(/invalid credentials/i);
  });

  it('uses --config flag to load custom config path', async () => {
    mockParseCliArgs.mockReturnValue({ ...VALID_ARGS, configPath: 'custom.yaml' });

    await main(['--config', 'custom.yaml']);

    expect(mockLoadConfig).toHaveBeenCalledWith('custom.yaml');
  });

  it('passes URL-extracted GID to getSheetInfo as targetGid', async () => {
    mockParseCliArgs.mockReturnValue({ ...VALID_ARGS, sheetGid: 2108589912 });
    mockGetSheetInfo.mockResolvedValue({ gid: 2108589912, title: 'Feb 2026' });

    await main([]);

    expect(mockGetSheetInfo).toHaveBeenCalledWith({}, 'sheet_123', 2108589912);
  });

  it('calls getSheetInfo without targetGid when sheetGid is null', async () => {
    mockParseCliArgs.mockReturnValue({ ...VALID_ARGS, sheetGid: null });
    mockGetSheetInfo.mockResolvedValue({ gid: 42, title: 'Sheet1' });

    await main([]);

    expect(mockGetSheetInfo).toHaveBeenCalledWith({}, 'sheet_123', undefined);
  });
});
