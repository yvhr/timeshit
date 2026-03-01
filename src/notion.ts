import { Client } from '@notionhq/client';
import type { NotionConfig, NotionFields, WorkEntry } from './types.js';

export function createNotionClient(token: string): Client {
  return new Client({ auth: token });
}

interface NotionTitleProperty {
  type: 'title';
  title: Array<{ plain_text: string }>;
}

interface NotionRichTextProperty {
  type: 'rich_text';
  rich_text: Array<{ plain_text: string }>;
}

interface NotionNumberProperty {
  type: 'number';
  number: number | null;
}

interface NotionSelectProperty {
  type: 'select';
  select: { name: string } | null;
}

type NotionProperty =
  | NotionTitleProperty
  | NotionRichTextProperty
  | NotionNumberProperty
  | NotionSelectProperty;

interface NotionPage {
  created_time: string;
  properties: Record<string, NotionProperty>;
}

function transformPage(page: NotionPage, fields: NotionFields): WorkEntry {
  // Date from created_time — use UTC to avoid timezone shift
  const created = new Date(page.created_time);
  const date = new Date(created.getUTCFullYear(), created.getUTCMonth(), created.getUTCDate());

  const titleProp = page.properties[fields.title] as NotionTitleProperty | undefined;
  const title = titleProp?.title?.map((t) => t.plain_text).join('') ?? '';

  const descProp = page.properties[fields.description] as NotionRichTextProperty | undefined;
  const description = descProp?.rich_text?.map((t) => t.plain_text).join('') ?? '';

  const durationProp = page.properties[fields.duration] as NotionNumberProperty | undefined;
  const durationMinutes = durationProp?.number ?? 0;

  const projectProp = page.properties[fields.project] as NotionSelectProperty | undefined;
  const project = projectProp?.select?.name ?? null;

  return Object.freeze({ date, title, description, durationMinutes, project });
}

export async function resolveDatabaseId(
  client: Client,
  databaseId: string,
): Promise<string> {
  try {
    // Probe with a minimal query to see if this ID is a valid data source
    await client.dataSources.query({
      data_source_id: databaseId,
      page_size: 1,
    });
    return databaseId;
  } catch (err: unknown) {
    const code = (err as Record<string, unknown>).code;
    if (code !== 'object_not_found') {
      throw err;
    }

    // The ID might be a page containing an inline database — search for it
    const searchResp = await client.search({
      filter: { property: 'object', value: 'data_source' as never },
    });

    const match = searchResp.results.find(
      (ds) => 'url' in ds && typeof ds.url === 'string' && ds.url.includes(databaseId),
    );

    if (!match) {
      throw err;
    }

    const title = 'title' in match && Array.isArray(match.title)
      ? (match.title as Array<{ plain_text: string }>).map((t) => t.plain_text).join('')
      : '(untitled)';
    console.log(`Resolved inline database "${title}" (${match.id}) from page ${databaseId}`);
    return match.id;
  }
}

export async function queryWorkEntries(
  client: Client,
  config: NotionConfig,
  from: Date,
  to: Date,
  project: string | null,
): Promise<readonly WorkEntry[]> {
  const timestampFilters = [
    {
      timestamp: 'created_time' as const,
      created_time: { on_or_after: formatDateForNotion(from) },
    },
    {
      timestamp: 'created_time' as const,
      created_time: { on_or_before: formatDateForNotion(to) },
    },
  ];

  const filters = project !== null
    ? [
        ...timestampFilters,
        {
          property: config.fields.project,
          select: { equals: project },
        },
      ]
    : timestampFilters;

  const entries: WorkEntry[] = [];
  let cursor: string | undefined = undefined;

  do {
    const response = await client.dataSources.query({
      data_source_id: config.databaseId,
      filter: { and: filters },
      sorts: [{ timestamp: 'created_time' as const, direction: 'ascending' as const }],
      start_cursor: cursor,
    });

    for (const page of response.results) {
      if ('created_time' in page && 'properties' in page) {
        entries.push(transformPage(page as NotionPage, config.fields));
      }
    }

    cursor = response.has_more ? (response.next_cursor ?? undefined) : undefined;
  } while (cursor);

  return Object.freeze(entries);
}

function formatDateForNotion(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}
