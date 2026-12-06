import type { Pool } from 'pg';

export function openLocalDatabase(
  path?: string,
  options?: { connectionString?: string },
): Promise<{
  pool: Pool;
  migrate(): Promise<void>;
  close(): Promise<void>;
}>;
