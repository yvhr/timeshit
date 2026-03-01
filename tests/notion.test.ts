import { describe, it, expect, vi, beforeEach } from 'vitest';
import { createNotionClient, queryWorkEntries, resolveDatabaseId } from '../src/notion.js';
import type { NotionConfig } from '../src/types.js';

vi.mock('@notionhq/client', () => {
  return {
    Client: class MockClient {
      _auth: string;
      dataSources = { query: vi.fn() };
      search = vi.fn();
      constructor({ auth }: { auth: string }) {
        this._auth = auth;
      }
    },
  };
});

const FIELDS: NotionConfig['fields'] = {
  title: 'Name',
  description: 'Description',
  duration: 'Duration',
  project: 'Project',
};

const CONFIG: NotionConfig = {
  token: 'ntn_test',
  databaseId: 'db_123',
  fields: FIELDS,
  durationUnit: 'minutes',
};

function makePage(overrides: {
  createdTime?: string;
  title?: string;
  description?: string;
  duration?: number | null;
  project?: string | null;
} = {}) {
  return {
    created_time: overrides.createdTime ?? '2026-02-15T14:30:00.000Z',
    properties: {
      [FIELDS.title]: {
        type: 'title',
        title: [{ plain_text: overrides.title ?? 'Fix login bug' }],
      },
      [FIELDS.description]: {
        type: 'rich_text',
        rich_text: overrides.description !== undefined
          ? (overrides.description ? [{ plain_text: overrides.description }] : [])
          : [{ plain_text: 'Resolved auth timeout' }],
      },
      [FIELDS.duration]: {
        type: 'number',
        number: overrides.duration !== undefined ? overrides.duration : 45,
      },
      [FIELDS.project]: {
        type: 'select',
        select: overrides.project !== undefined
          ? (overrides.project ? { name: overrides.project } : null)
          : { name: 'ClientA' },
      },
    },
  };
}

describe('createNotionClient', () => {
  it('creates a Notion client with the given token', () => {
    const client = createNotionClient('ntn_abc');
    expect(client).toBeDefined();
  });
});

describe('queryWorkEntries', () => {
  let mockQuery: ReturnType<typeof vi.fn>;

  function getClient() {
    const client = createNotionClient('ntn_test');
    mockQuery = client.dataSources.query as ReturnType<typeof vi.fn>;
    return client;
  }

  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('returns correctly transformed entries', async () => {
    const client = getClient();
    mockQuery.mockResolvedValue({
      results: [makePage()],
      has_more: false,
      next_cursor: null,
    });

    const entries = await queryWorkEntries(
      client, CONFIG, new Date('2026-02-01'), new Date('2026-02-28'), null,
    );

    expect(entries).toHaveLength(1);
    expect(entries[0]!.title).toBe('Fix login bug');
    expect(entries[0]!.description).toBe('Resolved auth timeout');
    expect(entries[0]!.durationMinutes).toBe(45);
    expect(entries[0]!.project).toBe('ClientA');
  });

  it('extracts date from created_time (date only, UTC)', async () => {
    const client = getClient();
    mockQuery.mockResolvedValue({
      results: [makePage({ createdTime: '2026-02-15T23:59:00.000Z' })],
      has_more: false,
      next_cursor: null,
    });

    const entries = await queryWorkEntries(
      client, CONFIG, new Date('2026-02-01'), new Date('2026-02-28'), null,
    );

    expect(entries[0]!.date.getFullYear()).toBe(2026);
    expect(entries[0]!.date.getMonth()).toBe(1);
    expect(entries[0]!.date.getDate()).toBe(15);
  });

  it('handles pagination with next_cursor', async () => {
    const client = getClient();
    mockQuery
      .mockResolvedValueOnce({
        results: [makePage({ title: 'Task 1' })],
        has_more: true,
        next_cursor: 'cursor_abc',
      })
      .mockResolvedValueOnce({
        results: [makePage({ title: 'Task 2' })],
        has_more: false,
        next_cursor: null,
      });

    const entries = await queryWorkEntries(
      client, CONFIG, new Date('2026-02-01'), new Date('2026-02-28'), null,
    );

    expect(entries).toHaveLength(2);
    expect(entries[0]!.title).toBe('Task 1');
    expect(entries[1]!.title).toBe('Task 2');
    expect(mockQuery).toHaveBeenCalledTimes(2);
    expect(mockQuery.mock.calls[1]![0]).toHaveProperty('start_cursor', 'cursor_abc');
  });

  it('uses timestamp filter for created_time', async () => {
    const client = getClient();
    mockQuery.mockResolvedValue({ results: [], has_more: false, next_cursor: null });

    await queryWorkEntries(
      client, CONFIG, new Date('2026-02-01'), new Date('2026-02-28'), null,
    );

    const query = mockQuery.mock.calls[0]![0] as Record<string, unknown>;
    const filter = query.filter as { and: Array<Record<string, unknown>> };
    const timestampFilters = filter.and.filter(
      (f) => 'timestamp' in f && f.timestamp === 'created_time',
    );
    expect(timestampFilters).toHaveLength(2);
  });

  it('includes project filter when project is provided', async () => {
    const client = getClient();
    mockQuery.mockResolvedValue({ results: [], has_more: false, next_cursor: null });

    await queryWorkEntries(
      client, CONFIG, new Date('2026-02-01'), new Date('2026-02-28'), 'ClientA',
    );

    const query = mockQuery.mock.calls[0]![0] as Record<string, unknown>;
    const filter = query.filter as { and: Array<Record<string, unknown>> };
    const projectFilter = filter.and.find(
      (f) => 'property' in f && f.property === FIELDS.project,
    );
    expect(projectFilter).toBeDefined();
  });

  it('does not include project filter when project is null', async () => {
    const client = getClient();
    mockQuery.mockResolvedValue({ results: [], has_more: false, next_cursor: null });

    await queryWorkEntries(
      client, CONFIG, new Date('2026-02-01'), new Date('2026-02-28'), null,
    );

    const query = mockQuery.mock.calls[0]![0] as Record<string, unknown>;
    const filter = query.filter as { and: Array<Record<string, unknown>> };
    const projectFilter = filter.and.find(
      (f) => 'property' in f && f.property === FIELDS.project,
    );
    expect(projectFilter).toBeUndefined();
  });

  it('returns empty array when no entries match', async () => {
    const client = getClient();
    mockQuery.mockResolvedValue({ results: [], has_more: false, next_cursor: null });

    const entries = await queryWorkEntries(
      client, CONFIG, new Date('2026-02-01'), new Date('2026-02-28'), null,
    );

    expect(entries).toEqual([]);
  });

  it('handles entries with missing description', async () => {
    const client = getClient();
    mockQuery.mockResolvedValue({
      results: [makePage({ description: '' })],
      has_more: false,
      next_cursor: null,
    });

    const entries = await queryWorkEntries(
      client, CONFIG, new Date('2026-02-01'), new Date('2026-02-28'), null,
    );

    expect(entries[0]!.title).toBe('Fix login bug');
    expect(entries[0]!.description).toBe('');
  });

  it('handles entries with null duration (defaults to 0)', async () => {
    const client = getClient();
    mockQuery.mockResolvedValue({
      results: [makePage({ duration: null })],
      has_more: false,
      next_cursor: null,
    });

    const entries = await queryWorkEntries(
      client, CONFIG, new Date('2026-02-01'), new Date('2026-02-28'), null,
    );

    expect(entries[0]!.durationMinutes).toBe(0);
  });

  it('handles entries with null project', async () => {
    const client = getClient();
    mockQuery.mockResolvedValue({
      results: [makePage({ project: null })],
      has_more: false,
      next_cursor: null,
    });

    const entries = await queryWorkEntries(
      client, CONFIG, new Date('2026-02-01'), new Date('2026-02-28'), null,
    );

    expect(entries[0]!.project).toBeNull();
  });
});

describe('resolveDatabaseId', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('returns the original ID when dataSources.query succeeds', async () => {
    const client = createNotionClient('ntn_test');
    const mockQuery = client.dataSources.query as ReturnType<typeof vi.fn>;
    mockQuery.mockResolvedValue({ results: [], has_more: false, next_cursor: null });

    const resolved = await resolveDatabaseId(client, 'db-uuid-123');
    expect(resolved).toBe('db-uuid-123');
  });

  it('searches for inline database when ID is a page (object_not_found)', async () => {
    const client = createNotionClient('ntn_test');
    const mockQuery = client.dataSources.query as ReturnType<typeof vi.fn>;
    const mockSearch = client.search as ReturnType<typeof vi.fn>;

    const notFoundErr = new Error('not found');
    (notFoundErr as Record<string, unknown>).code = 'object_not_found';
    mockQuery.mockRejectedValue(notFoundErr);

    mockSearch.mockResolvedValue({
      results: [
        {
          id: 'real-db-id-456',
          url: 'https://www.notion.so/page-id-abc',
          title: [{ plain_text: 'My DB' }],
        },
      ],
    });

    const resolved = await resolveDatabaseId(client, 'page-id-abc');
    expect(resolved).toBe('real-db-id-456');
    expect(mockSearch).toHaveBeenCalledWith({
      filter: { property: 'object', value: 'data_source' },
    });
  });

  it('throws original error when search finds no matching database', async () => {
    const client = createNotionClient('ntn_test');
    const mockQuery = client.dataSources.query as ReturnType<typeof vi.fn>;
    const mockSearch = client.search as ReturnType<typeof vi.fn>;

    const notFoundErr = new Error('not found');
    (notFoundErr as Record<string, unknown>).code = 'object_not_found';
    mockQuery.mockRejectedValue(notFoundErr);

    mockSearch.mockResolvedValue({ results: [] });

    await expect(resolveDatabaseId(client, 'bad-id')).rejects.toThrow('not found');
  });

  it('re-throws non-object_not_found errors without searching', async () => {
    const client = createNotionClient('ntn_test');
    const mockQuery = client.dataSources.query as ReturnType<typeof vi.fn>;
    const mockSearch = client.search as ReturnType<typeof vi.fn>;

    mockQuery.mockRejectedValue(new Error('unauthorized'));

    await expect(resolveDatabaseId(client, 'db-123')).rejects.toThrow('unauthorized');
    expect(mockSearch).not.toHaveBeenCalled();
  });
});
