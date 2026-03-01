import { loadConfig, parseCliArgs } from './config.js';
import { createNotionClient, queryWorkEntries, resolveDatabaseId } from './notion.js';
import {
  createSheetsClient,
  workEntriesToSheetRows,
  getSheetInfo,
  findEndRow,
  ensureSpace,
  mergeCellsForRows,
  writeRows,
} from './sheets.js';
import { parseColumnRange } from './config.js';
import type { SyncResult } from './types.js';

function truncate(text: string, max: number): string {
  return text.length > max ? text.slice(0, max) + '...' : text;
}

export async function main(argv: string[] = process.argv.slice(2)): Promise<SyncResult | null> {
  // Parse --config first to know where to load config from
  let configPath = 'timeshit.yaml';
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--config' && argv[i + 1]) {
      configPath = argv[i + 1]!;
    }
  }

  const config = loadConfig(configPath);
  const args = parseCliArgs(argv, config.defaults.project);

  // Query Notion
  const notionClient = createNotionClient(config.notion.token);
  const resolvedDbId = await resolveDatabaseId(notionClient, config.notion.databaseId);
  const notionConfig = resolvedDbId !== config.notion.databaseId
    ? Object.freeze({ ...config.notion, databaseId: resolvedDbId })
    : config.notion;
  const entries = await queryWorkEntries(
    notionClient,
    notionConfig,
    args.from,
    args.to,
    args.project,
  );

  if (entries.length === 0) {
    console.warn('No entries found for the specified date range.');
    return null;
  }

  const totalMinutes = entries.reduce((sum, e) => sum + e.durationMinutes, 0);
  const totalHours = totalMinutes / 60;

  // Connect to Sheets (pre-flight check — also runs during dry-run when sheet ID is available)
  let sheetsClient: Awaited<ReturnType<typeof createSheetsClient>> | null = null;
  let sheetGid: number | null = null;
  let sheetTitle = '';
  if (args.sheetId) {
    sheetsClient = await createSheetsClient(config.googleSheets.serviceAccountKeyPath);
    const info = await getSheetInfo(sheetsClient, args.sheetId, args.sheetGid ?? undefined);
    sheetGid = info.gid;
    sheetTitle = info.title;
    console.log(`Sheets connection verified: "${sheetTitle}" (gid=${sheetGid})`);
  }

  // Dry run — print and exit
  if (args.dryRun) {
    console.log('Dry run — entries that would be synced:\n');
    for (const entry of entries) {
      const desc = entry.description ? ` — ${truncate(entry.description, 50)}` : '';
      const hours = config.notion.durationUnit === 'minutes'
        ? entry.durationMinutes / 60
        : entry.durationMinutes;
      console.log(`  ${entry.date.toLocaleDateString()}  ${entry.title}${desc}  (${hours}h)`);
    }
    console.log(`\nTotal: ${entries.length} entries, ${totalHours.toFixed(1)}h`);
    return null;
  }

  // Determine end row boundary (from config or auto-detect summary row)
  const writeStartRow = config.googleSheets.startRow;
  let endRow = config.googleSheets.endRow;
  if (endRow === null) {
    const dateRange = parseColumnRange(config.googleSheets.columns.date);
    const hoursRange = parseColumnRange(config.googleSheets.columns.hours);
    endRow = await findEndRow(
      sheetsClient!,
      args.sheetId,
      writeStartRow,
      dateRange.startLetter,
      hoursRange.endLetter,
      sheetTitle,
    );
  }

  // If there's a boundary row and we need more space, insert rows above it
  if (endRow !== null) {
    await ensureSpace(sheetsClient!, args.sheetId, writeStartRow, endRow, entries.length, sheetGid!);
  }

  // Transform and write
  const rows = workEntriesToSheetRows(entries, config.notion.durationUnit);
  const rowsWritten = await writeRows(
    sheetsClient!,
    args.sheetId,
    rows,
    writeStartRow,
    config.googleSheets.columns,
    sheetTitle,
  );

  // Merge cells for new rows
  await mergeCellsForRows(
    sheetsClient!,
    args.sheetId,
    sheetGid!,
    writeStartRow,
    rowsWritten,
    config.googleSheets.columns,
  );

  const result: SyncResult = Object.freeze({
    entriesCount: entries.length,
    totalMinutes,
    totalHours,
    rowsWritten,
  });

  console.log(`Synced ${result.entriesCount} entries (${result.totalMinutes} minutes / ${result.totalHours.toFixed(1)} hours)`);

  return result;
}

// Run when executed directly (not during tests)
const entryScript = process.argv[1] ?? '';
const isDirectRun = entryScript.endsWith('src/index.ts') || entryScript.endsWith('src/index.js');
if (isDirectRun) {
  main().catch((err: Error) => {
    console.error(`Error: ${err.message}`);
    process.exit(1);
  });
}
