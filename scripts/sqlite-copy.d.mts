import type { Pool } from 'pg';

export function copySqlite(
  path: string,
  pool: Pool,
): Promise<{
  status: 'source-missing' | 'already-copied' | 'copied';
  counts: Record<string, number>;
}>;
