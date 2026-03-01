/** Notion field name mappings from config */
export interface NotionFields {
  readonly title: string;
  readonly description: string;
  readonly duration: string;
  readonly project: string;
}

/** Notion configuration from YAML */
export interface NotionConfig {
  readonly token: string;
  readonly databaseId: string;
  readonly fields: NotionFields;
  readonly durationUnit: 'minutes' | 'hours';
}

/** Google Sheet column mappings — supports merged ranges like "A:B" */
export interface SheetColumns {
  readonly date: string;   // e.g., "A:B" (merged range)
  readonly tasks: string;  // e.g., "C:F" (merged range)
  readonly hours: string;  // e.g., "G" (single column)
}

/** Google Sheets configuration from YAML */
export interface SheetsConfig {
  readonly serviceAccountKeyPath: string;
  readonly startRow: number;
  readonly endRow: number | null;
  readonly columns: SheetColumns;
}

/** Default settings from YAML */
export interface DefaultsConfig {
  readonly dateFormat: string;
  readonly project: string | null;
}

/** Full application config parsed from timeshit.yaml */
export interface AppConfig {
  readonly notion: NotionConfig;
  readonly googleSheets: SheetsConfig;
  readonly defaults: DefaultsConfig;
}

/** A single work log entry from Notion, already transformed */
export interface WorkEntry {
  readonly date: Date;
  readonly title: string;
  readonly description: string;
  readonly durationMinutes: number;
  readonly project: string | null;
}

/** A row ready to be written to Google Sheets */
export interface SheetRow {
  readonly date: string;
  readonly tasks: string;
  readonly hours: number;
}

/** Result of parsing a sheet ID or URL */
export interface SheetIdInfo {
  readonly spreadsheetId: string;
  readonly gid: number | null;
}

/** Parsed CLI arguments */
export interface CliArgs {
  readonly sheetId: string;
  readonly sheetGid: number | null;
  readonly from: Date;
  readonly to: Date;
  readonly project: string | null;
  readonly dryRun: boolean;
  readonly configPath: string;
}

/** Result of a sync operation */
export interface SyncResult {
  readonly entriesCount: number;
  readonly totalMinutes: number;
  readonly totalHours: number;
  readonly rowsWritten: number;
}

/** Parsed column range — e.g., "A:B" becomes { startCol: 0, endCol: 1 } */
export interface ColumnRange {
  readonly startCol: number;
  readonly endCol: number;
  readonly startLetter: string;
  readonly endLetter: string;
}
