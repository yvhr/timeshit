# timeshit

CLI tool that syncs work entries from a Notion database into a Google Sheets timesheet.

## What it does

Queries a Notion database for time-tracked work entries, transforms them into timesheet rows, and appends them to a Google Sheets spreadsheet. Handles merged cells, summary row detection, and automatic row insertion.

## Prerequisites

- [Node.js 22](https://nodejs.org/) (pinned via [mise](https://mise.jdx.dev/))
- A Notion integration token with access to your work-log database
- A Google Cloud service account with the Sheets API enabled, and its JSON key file
- The target spreadsheet shared with the service account email

> New to these? See [Setup Guide](#setup-guide) below for step-by-step instructions.

## Installation

```sh
git clone <repo-url> && cd timeshit
mise install        # installs Node 22
npm install
```

## Configuration

Copy the example config and fill in your values:

```sh
cp timeshit.example.yaml timeshit.yaml
```

### `timeshit.yaml` structure

```yaml
notion:
  token: "ntn_..."                 # Notion integration token
  database_id: "abc123..."         # Notion database ID (32-char hex)
  fields:
    title: "Name"                  # title property -> task name
    description: "Description"     # rich_text property -> task description
    duration: "Duration"           # number property -> time spent
    project: "Project"             # select property -> project filter
  duration_unit: "minutes"         # "minutes" or "hours"

google_sheets:
  service_account_key_path: "./service-account-key.json"
  start_row: 10                    # first data row in your template
  # end_row: 45                    # row with formulas — data inserts above it
                                   # omit to auto-detect "Total" or =SUM()
  columns:
    date: "A:B"                    # merged range for date (MM/DD/YYYY)
    tasks: "C:F"                   # merged range for task description
    hours: "G"                     # single column for hours

defaults:
  date_format: "MM/DD/YYYY"
  project: null                    # default --project filter (null = all)
```

Adjust `fields` to match your Notion database property names, and `columns` to match your spreadsheet layout.

## Usage

```sh
# Basic — sync current month to a spreadsheet
npx tsx src/index.ts <sheet-id-or-url>

# Using a full Google Sheets URL (gid is extracted automatically)
npx tsx src/index.ts "https://docs.google.com/spreadsheets/d/SHEET_ID/edit?gid=0#gid=0"

# Dry run — preview entries without writing
npx tsx src/index.ts --dry-run

# Filter by date range
npx tsx src/index.ts <sheet-id> --from 2026-01-01 --to 2026-01-31

# Filter by project
npx tsx src/index.ts <sheet-id> --project "Client A"

# Custom config file
npx tsx src/index.ts <sheet-id> --config path/to/config.yaml
```

### npm scripts

```sh
npm run sync              # same as npx tsx src/index.ts
npm run sync:dry          # dry run
```

### CLI flags

| Flag | Description | Default |
|------|-------------|---------|
| `<sheet-id-or-url>` | Spreadsheet ID or full URL (positional, required unless `--dry-run`) | — |
| `--from YYYY-MM-DD` | Start date filter | First day of current month |
| `--to YYYY-MM-DD` | End date filter | Last day of current month |
| `--project NAME` | Filter entries by Notion project | `defaults.project` from config |
| `--dry-run` | Preview entries without writing to Sheets | `false` |
| `--config PATH` | Path to config file | `timeshit.yaml` |

## Development

```sh
# Run tests
npm test

# Run tests in watch mode
npm run test:watch

# Coverage report
npm run test:coverage

# Type check
npm run lint
```

### Project structure

```
src/
  index.ts    — CLI entry point, orchestration
  config.ts   — YAML loading, validation, CLI arg parsing
  notion.ts   — Notion API query + transform
  sheets.ts   — Google Sheets client, row writing, cell merging
  types.ts    — All TypeScript interfaces
tests/        — Mirrors src/ with .test.ts files
```

## How it works

1. **Load config** — reads `timeshit.yaml`, validates all sections
2. **Parse CLI args** — extracts sheet ID (from URL or raw ID), date range, filters
3. **Query Notion** — fetches work entries via `dataSources.query()`, paginates automatically, filters by date and optional project
4. **Transform** — converts Notion pages to sheet rows (date, task name + description, hours)
5. **Prepare sheet** — finds the summary/total row, inserts blank rows above it if needed
6. **Write rows** — writes data into the correct column ranges
7. **Merge cells** — merges multi-column ranges (e.g., date across A:B) for each new row

## Setup Guide

### Notion Integration

1. Go to [notion.so/my-integrations](https://www.notion.so/my-integrations) and click **New integration**
2. Name it (e.g., `timesheet-sync`) and select the workspace where your work log lives
3. Copy the **Internal Integration Token** (starts with `ntn_`)
4. Go to your work-log Notion page, click **···** (top-right) → **Connections** → add your integration
5. Copy the **Database ID** from the page URL — it's the 32-character hex string before the `?`:
   ```
   https://www.notion.so/{workspace}/{database_id}?v=...
   ```
   The config also accepts a full Notion URL or a UUID with dashes.

### Google Sheets Service Account

1. Go to [console.cloud.google.com](https://console.cloud.google.com/) and create a project (or use an existing one)
2. Enable the **Google Sheets API**: APIs & Services → Library → search "Google Sheets API" → Enable
3. Create a **Service Account**: APIs & Services → Credentials → Create Credentials → Service Account
4. Create a JSON key for the service account: click the account → Keys → Add Key → JSON
5. Download the key file and save it as `service-account-key.json` in the project root
6. **Share your target spreadsheet** with the service account's `client_email` (from the JSON key) — give it **Editor** access

The **Sheet ID** is the string between `/d/` and `/edit` in the spreadsheet URL:
```
https://docs.google.com/spreadsheets/d/{SHEET_ID}/edit
```
