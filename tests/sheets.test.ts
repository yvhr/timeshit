import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  formatDate,
  workEntriesToSheetRows,
  createSheetsClient,
  getSheetGid,
  getSheetInfo,
  findEndRow,
  ensureSpace,
  mergeCellsForRows,
  writeRows,
  columnLetterToIndex,
} from '../src/sheets.js';
import { parseColumnRange } from '../src/config.js';
import type { WorkEntry, SheetColumns } from '../src/types.js';

const COLUMNS: SheetColumns = {
  date: 'A:B',
  tasks: 'C:F',
  hours: 'G',
};

describe('columnLetterToIndex', () => {
  it('converts A to 0', () => expect(columnLetterToIndex('A')).toBe(0));
  it('converts B to 1', () => expect(columnLetterToIndex('B')).toBe(1));
  it('converts G to 6', () => expect(columnLetterToIndex('G')).toBe(6));
});

describe('formatDate', () => {
  it('formats date as MM/DD/YYYY', () => {
    expect(formatDate(new Date(2026, 1, 5))).toBe('02/05/2026');
  });

  it('zero-pads single-digit months and days', () => {
    expect(formatDate(new Date(2026, 0, 9))).toBe('01/09/2026');
  });

  it('handles December 31', () => {
    expect(formatDate(new Date(2026, 11, 31))).toBe('12/31/2026');
  });
});

describe('workEntriesToSheetRows', () => {
  const entries: readonly WorkEntry[] = [
    { date: new Date(2026, 1, 15), title: 'Fix login', description: 'Auth timeout issue', durationMinutes: 45, project: 'X' },
    { date: new Date(2026, 1, 16), title: 'Add tests', description: '', durationMinutes: 30, project: null },
  ];

  it('combines title and description with newline for tasks', () => {
    const rows = workEntriesToSheetRows(entries, 'minutes');
    expect(rows[0]!.tasks).toBe('Fix login\n— Auth timeout issue');
  });

  it('uses title only when description is empty', () => {
    const rows = workEntriesToSheetRows(entries, 'minutes');
    expect(rows[1]!.tasks).toBe('Add tests');
  });

  it('converts minutes to hours when durationUnit is minutes', () => {
    const rows = workEntriesToSheetRows(entries, 'minutes');
    expect(rows[0]!.hours).toBe(0.75); // 45/60
    expect(rows[1]!.hours).toBe(0.5);  // 30/60
  });

  it('passes through hours when durationUnit is hours', () => {
    const rows = workEntriesToSheetRows(entries, 'hours');
    expect(rows[0]!.hours).toBe(45);
    expect(rows[1]!.hours).toBe(30);
  });

  it('formats dates as MM/DD/YYYY', () => {
    const rows = workEntriesToSheetRows(entries, 'minutes');
    expect(rows[0]!.date).toBe('02/15/2026');
  });

  it('returns empty array for empty entries', () => {
    expect(workEntriesToSheetRows([], 'minutes')).toEqual([]);
  });
});

describe('getSheetGid', () => {
  it('returns sheetId from first sheet', async () => {
    const sheets = {
      spreadsheets: {
        get: vi.fn().mockResolvedValue({
          data: { sheets: [{ properties: { sheetId: 42, title: 'Sheet1' } }] },
        }),
      },
    } as unknown;
    const gid = await getSheetGid(sheets as any, 'spreadsheet_123');
    expect(gid).toBe(42);
  });

  it('throws when sheet not found', async () => {
    const sheets = {
      spreadsheets: {
        get: vi.fn().mockResolvedValue({ data: { sheets: [] } }),
      },
    } as unknown;
    await expect(getSheetGid(sheets as any, 'spreadsheet_123')).rejects.toThrow(
      /could not find sheet/i,
    );
  });
});

describe('getSheetInfo', () => {
  const SHEETS_DATA = [
    { properties: { sheetId: 100, title: 'Oct 2025' } },
    { properties: { sheetId: 200, title: 'Nov 2025' } },
    { properties: { sheetId: 300, title: "Bob's Sheet" } },
  ];

  function mockApi() {
    return {
      spreadsheets: {
        get: vi.fn().mockResolvedValue({ data: { sheets: SHEETS_DATA } }),
      },
    } as unknown;
  }

  it('returns first sheet when no targetGid specified', async () => {
    const info = await getSheetInfo(mockApi() as any, 'spreadsheet_123');
    expect(info.gid).toBe(100);
    expect(info.title).toBe('Oct 2025');
  });

  it('finds sheet by targetGid', async () => {
    const info = await getSheetInfo(mockApi() as any, 'spreadsheet_123', 200);
    expect(info.gid).toBe(200);
    expect(info.title).toBe('Nov 2025');
  });

  it('throws when targetGid not found', async () => {
    await expect(getSheetInfo(mockApi() as any, 'spreadsheet_123', 999))
      .rejects.toThrow(/gid=999/);
  });

  it('returns title with special characters', async () => {
    const info = await getSheetInfo(mockApi() as any, 'spreadsheet_123', 300);
    expect(info.title).toBe("Bob's Sheet");
  });
});

describe('findEndRow', () => {
  function mockSheets(values: (string | undefined)[][]) {
    return {
      spreadsheets: {
        values: {
          get: vi.fn().mockResolvedValue({ data: { values } }),
        },
      },
    } as unknown;
  }

  it('finds a row containing "Total"', async () => {
    const sheets = mockSheets([
      ['02/01/2026', '', '', '', '', '', '2'],
      ['', '', '', '', '', '', ''],
      ['Total', '', '', '', '', '', '=SUM(G10:G12)'],
    ]);
    const row = await findEndRow(sheets as any, 'sheet_123', 10, 'A', 'G');
    expect(row).toBe(12); // row 10 + offset 2
  });

  it('finds a row with =SUM formula', async () => {
    const sheets = mockSheets([
      ['02/01/2026', '', '', '', '', '', '2'],
      ['', '', '', '', '', '', ''],
      ['', '', '', '', '', '', '=SUM(G10:G10)'],
    ]);
    const row = await findEndRow(sheets as any, 'sheet_123', 10, 'A', 'G');
    expect(row).toBe(12);
  });

  it('returns null when no summary found', async () => {
    const sheets = mockSheets([
      ['02/01/2026', '', '', '', '', '', '2'],
    ]);
    const row = await findEndRow(sheets as any, 'sheet_123', 10, 'A', 'G');
    expect(row).toBeNull();
  });

  it('returns null when sheet area is empty', async () => {
    const sheets = mockSheets([]);
    const row = await findEndRow(sheets as any, 'sheet_123', 10, 'A', 'G');
    expect(row).toBeNull();
  });

  it('returns null for null response data', async () => {
    const sheets = {
      spreadsheets: {
        values: {
          get: vi.fn().mockResolvedValue({ data: {} }),
        },
      },
    } as unknown;
    const row = await findEndRow(sheets as any, 'sheet_123', 10, 'A', 'G');
    expect(row).toBeNull();
  });

  it('prefixes range with sheet title when provided', async () => {
    const getFn = vi.fn().mockResolvedValue({ data: { values: [] } });
    const sheets = { spreadsheets: { values: { get: getFn } } } as unknown;

    await findEndRow(sheets as any, 'sheet_123', 10, 'A', 'G', 'Feb 2026');

    expect(getFn.mock.calls[0]![0].range).toBe("'Feb 2026'!A10:G");
  });

  it('escapes single quotes in sheet title', async () => {
    const getFn = vi.fn().mockResolvedValue({ data: { values: [] } });
    const sheets = { spreadsheets: { values: { get: getFn } } } as unknown;

    await findEndRow(sheets as any, 'sheet_123', 10, 'A', 'G', "Bob's Sheet");

    expect(getFn.mock.calls[0]![0].range).toBe("'Bob''s Sheet'!A10:G");
  });
});

describe('ensureSpace', () => {
  it('does nothing when enough space exists', async () => {
    const sheets = { spreadsheets: { batchUpdate: vi.fn() } } as unknown;
    await ensureSpace(sheets as any, 'sheet_123', 10, 50, 33, 0);
    expect((sheets as any).spreadsheets.batchUpdate).not.toHaveBeenCalled();
  });

  it('inserts rows above endRow when not enough space', async () => {
    const batchUpdate = vi.fn().mockResolvedValue({});
    const sheets = { spreadsheets: { batchUpdate } } as unknown;
    // startRow=10, endRow=15, need 10 rows → available=5, insert 5
    await ensureSpace(sheets as any, 'sheet_123', 10, 15, 10, 42);
    expect(batchUpdate).toHaveBeenCalledWith({
      spreadsheetId: 'sheet_123',
      requestBody: {
        requests: [{
          insertDimension: {
            range: {
              sheetId: 42,
              dimension: 'ROWS',
              startIndex: 14, // endRow - 1 (0-indexed)
              endIndex: 19,   // 14 + 5
            },
            inheritFromBefore: false,
          },
        }],
      },
    });
  });

  it('does nothing when needed exactly fits available space', async () => {
    const sheets = { spreadsheets: { batchUpdate: vi.fn() } } as unknown;
    await ensureSpace(sheets as any, 'sheet_123', 10, 15, 5, 0);
    expect((sheets as any).spreadsheets.batchUpdate).not.toHaveBeenCalled();
  });
});

describe('mergeCellsForRows', () => {
  it('generates merge requests for date and tasks ranges', async () => {
    const batchUpdate = vi.fn().mockResolvedValue({});
    const sheets = { spreadsheets: { batchUpdate } } as unknown;

    await mergeCellsForRows(sheets as any, 'sheet_123', 0, 10, 2, COLUMNS);

    expect(batchUpdate).toHaveBeenCalledTimes(1);
    const requests = batchUpdate.mock.calls[0]![0].requestBody.requests;
    // 2 rows x 2 merges (date A:B + tasks C:F) = 4 requests
    expect(requests).toHaveLength(4);

    // First row date merge (A:B, row 10 = index 9)
    expect(requests[0].mergeCells.range).toEqual({
      sheetId: 0, startRowIndex: 9, endRowIndex: 10,
      startColumnIndex: 0, endColumnIndex: 2,
    });
    // First row tasks merge (C:F, row 10 = index 9)
    expect(requests[1].mergeCells.range).toEqual({
      sheetId: 0, startRowIndex: 9, endRowIndex: 10,
      startColumnIndex: 2, endColumnIndex: 6,
    });
  });

  it('skips merge for single-column ranges', async () => {
    const batchUpdate = vi.fn().mockResolvedValue({});
    const sheets = { spreadsheets: { batchUpdate } } as unknown;
    const singleCols: SheetColumns = { date: 'A', tasks: 'C', hours: 'G' };

    await mergeCellsForRows(sheets as any, 'sheet_123', 0, 10, 1, singleCols);

    // No merges needed — all single columns
    expect(batchUpdate).not.toHaveBeenCalled();
  });
});

describe('writeRows', () => {
  it('writes values at correct positions for merged layout', async () => {
    const updateFn = vi.fn().mockResolvedValue({});
    const sheets = { spreadsheets: { values: { update: updateFn } } } as unknown;

    const rows = [
      { date: '02/15/2026', tasks: 'Task A\nDescription A', hours: 0.75 },
      { date: '02/16/2026', tasks: 'Task B', hours: 0.5 },
    ];

    const count = await writeRows(sheets as any, 'sheet_123', rows, 10, COLUMNS);

    expect(count).toBe(2);
    expect(updateFn).toHaveBeenCalledWith({
      spreadsheetId: 'sheet_123',
      range: 'A10:G11',
      valueInputOption: 'RAW',
      requestBody: {
        values: [
          ['02/15/2026', '', 'Task A\nDescription A', '', '', '', 0.75],
          ['02/16/2026', '', 'Task B', '', '', '', 0.5],
        ],
      },
    });
  });

  it('uses RAW valueInputOption (no formula interpretation)', async () => {
    const updateFn = vi.fn().mockResolvedValue({});
    const sheets = { spreadsheets: { values: { update: updateFn } } } as unknown;

    await writeRows(sheets as any, 'sheet_123', [{ date: '02/15/2026', tasks: 'Test', hours: 1 }], 10, COLUMNS);

    expect(updateFn.mock.calls[0]![0]).toHaveProperty('valueInputOption', 'RAW');
  });

  it('prefixes range with sheet title when provided', async () => {
    const updateFn = vi.fn().mockResolvedValue({});
    const sheets = { spreadsheets: { values: { update: updateFn } } } as unknown;

    await writeRows(
      sheets as any, 'sheet_123',
      [{ date: '02/15/2026', tasks: 'Test', hours: 1 }],
      10, COLUMNS, 'Feb 2026',
    );

    expect(updateFn.mock.calls[0]![0].range).toBe("'Feb 2026'!A10:G10");
  });
});

describe('createSheetsClient', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('throws descriptive error when key file not found', async () => {
    await expect(createSheetsClient('/nonexistent/key.json')).rejects.toThrow(
      /service account key file not found/i,
    );
  });
});
