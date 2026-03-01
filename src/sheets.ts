import fs from 'node:fs';
import path from 'node:path';
import { google, type sheets_v4 } from 'googleapis';
import { parseColumnRange } from './config.js';
import type { WorkEntry, SheetColumns, SheetRow } from './types.js';

export function columnLetterToIndex(letter: string): number {
  const upper = letter.toUpperCase();
  if (upper.length !== 1 || upper < 'A' || upper > 'Z') {
    throw new Error(`Column letter must be a single character A-Z, got: "${letter}"`);
  }
  return upper.charCodeAt(0) - 65;
}

export async function createSheetsClient(keyPath: string): Promise<sheets_v4.Sheets> {
  const resolved = path.resolve(keyPath);
  let keyContent: string;
  try {
    keyContent = fs.readFileSync(resolved, 'utf-8');
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
      throw new Error(`Service account key file not found: ${resolved}`);
    }
    throw err;
  }

  const key = JSON.parse(keyContent) as { client_email: string; private_key: string };
  const auth = new google.auth.GoogleAuth({
    credentials: key,
    scopes: ['https://www.googleapis.com/auth/spreadsheets'],
  });

  return google.sheets({ version: 'v4', auth });
}

export function formatDate(date: Date): string {
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  const y = date.getFullYear();
  return `${m}/${d}/${y}`;
}

export function workEntriesToSheetRows(
  entries: readonly WorkEntry[],
  durationUnit: 'minutes' | 'hours',
): readonly SheetRow[] {
  return Object.freeze(
    entries.map((entry) => {
      const tasks = entry.description
        ? `${entry.title}\n— ${entry.description}`
        : entry.title;

      const hours = durationUnit === 'minutes'
        ? entry.durationMinutes / 60
        : entry.durationMinutes;

      return Object.freeze({ date: formatDate(entry.date), tasks, hours });
    }),
  );
}

export interface SheetInfo {
  readonly gid: number;
  readonly title: string;
}

export async function getSheetInfo(
  sheets: sheets_v4.Sheets,
  spreadsheetId: string,
  targetGid?: number,
): Promise<SheetInfo> {
  const response = await sheets.spreadsheets.get({
    spreadsheetId,
    fields: 'sheets.properties.sheetId,sheets.properties.title',
  });

  const sheetList = response.data.sheets ?? [];

  if (targetGid !== undefined) {
    const match = sheetList.find((s) => s.properties?.sheetId === targetGid);
    if (!match?.properties?.title) {
      throw new Error(`Could not find sheet with gid=${targetGid}`);
    }
    return Object.freeze({ gid: targetGid, title: match.properties.title });
  }

  const first = sheetList[0];
  const gid = first?.properties?.sheetId;
  const title = first?.properties?.title;
  if (gid === undefined || gid === null || !title) {
    throw new Error('Could not find sheet at index 0');
  }
  return Object.freeze({ gid, title });
}

export async function getSheetGid(
  sheets: sheets_v4.Sheets,
  spreadsheetId: string,
  sheetIndex: number = 0,
): Promise<number> {
  const info = await getSheetInfo(sheets, spreadsheetId);
  return info.gid;
}

function sheetRange(sheetTitle: string, range: string): string {
  return `'${sheetTitle.replace(/'/g, "''")}'!${range}`;
}

export async function findEndRow(
  sheets: sheets_v4.Sheets,
  spreadsheetId: string,
  startRow: number,
  dateColLetter: string,
  hoursColLetter: string,
  sheetTitle: string = '',
): Promise<number | null> {
  const bare = `${dateColLetter}${startRow}:${hoursColLetter}`;
  const range = sheetTitle ? sheetRange(sheetTitle, bare) : bare;
  const response = await sheets.spreadsheets.values.get({
    spreadsheetId,
    range,
    valueRenderOption: 'FORMULA',
  });

  const values = response.data.values;
  if (!values || values.length === 0) {
    return null;
  }

  for (let i = 0; i < values.length; i++) {
    const row = values[i]!;
    const isBlank = row.every((cell) => !cell || String(cell).trim() === '');
    if (isBlank) continue;

    const isSummary = row.some((cell) => {
      const str = String(cell);
      return /total/i.test(str) || /^=SUM\(/i.test(str);
    });

    if (isSummary) {
      return startRow + i;
    }
  }

  return null;
}

export async function ensureSpace(
  sheets: sheets_v4.Sheets,
  spreadsheetId: string,
  startRow: number,
  endRow: number,
  needed: number,
  sheetGid: number,
): Promise<void> {
  const available = endRow - startRow;
  if (available >= needed) {
    return;
  }

  const toInsert = needed - available;
  // Insert rows just above the end row (0-indexed for batchUpdate API)
  const insertIndex = endRow - 1;

  await sheets.spreadsheets.batchUpdate({
    spreadsheetId,
    requestBody: {
      requests: [{
        insertDimension: {
          range: {
            sheetId: sheetGid,
            dimension: 'ROWS',
            startIndex: insertIndex,
            endIndex: insertIndex + toInsert,
          },
          inheritFromBefore: false,
        },
      }],
    },
  });
}

export async function mergeCellsForRows(
  sheets: sheets_v4.Sheets,
  spreadsheetId: string,
  sheetGid: number,
  startRow: number,
  rowCount: number,
  columns: SheetColumns,
): Promise<void> {
  const requests: object[] = [];

  for (let i = 0; i < rowCount; i++) {
    const rowIndex = startRow + i - 1; // Convert to 0-indexed

    for (const rangeStr of [columns.date, columns.tasks, columns.hours]) {
      const parsed = parseColumnRange(rangeStr);
      // Only merge if the range spans more than one column
      if (parsed.endCol > parsed.startCol) {
        requests.push({
          mergeCells: {
            range: {
              sheetId: sheetGid,
              startRowIndex: rowIndex,
              endRowIndex: rowIndex + 1,
              startColumnIndex: parsed.startCol,
              endColumnIndex: parsed.endCol + 1,
            },
            mergeType: 'MERGE_ALL',
          },
        });
      }
    }
  }

  if (requests.length > 0) {
    await sheets.spreadsheets.batchUpdate({
      spreadsheetId,
      requestBody: { requests },
    });
  }
}

export async function writeRows(
  sheets: sheets_v4.Sheets,
  spreadsheetId: string,
  rows: readonly SheetRow[],
  startRow: number,
  columns: SheetColumns,
  sheetTitle: string = '',
): Promise<number> {
  const dateRange = parseColumnRange(columns.date);
  const tasksRange = parseColumnRange(columns.tasks);
  const hoursRange = parseColumnRange(columns.hours);

  // Total columns span from first column to last column
  const firstCol = Math.min(dateRange.startCol, tasksRange.startCol, hoursRange.startCol);
  const lastCol = Math.max(dateRange.endCol, tasksRange.endCol, hoursRange.endCol);
  const totalCols = lastCol - firstCol + 1;

  const values = rows.map((row) => {
    const arr = new Array<string | number | ''>(totalCols).fill('');
    arr[dateRange.startCol - firstCol] = row.date;
    arr[tasksRange.startCol - firstCol] = row.tasks;
    arr[hoursRange.startCol - firstCol] = row.hours;
    return arr;
  });

  const startColLetter = String.fromCharCode(65 + firstCol);
  const endColLetter = String.fromCharCode(65 + lastCol);
  const endRow = startRow + rows.length - 1;
  const bare = `${startColLetter}${startRow}:${endColLetter}${endRow}`;
  const range = sheetTitle ? sheetRange(sheetTitle, bare) : bare;

  await sheets.spreadsheets.values.update({
    spreadsheetId,
    range,
    valueInputOption: 'RAW',
    requestBody: { values },
  });

  return rows.length;
}
