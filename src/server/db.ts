import type { Pool, PoolClient } from 'pg';

export interface Result<Row = Record<string, unknown>> {
  results: Row[];
  meta: { changes: number };
}

export interface Statement {
  readonly text: string;
  readonly parameters: unknown[];
  bind(...parameters: unknown[]): Statement;
  first<Row = Record<string, unknown>>(column?: string): Promise<Row | null>;
  all<Row = Record<string, unknown>>(): Promise<Result<Row>>;
  run(): Promise<Result>;
}

export interface Database {
  prepare(text: string): Statement;
  batch(statements: Statement[]): Promise<Result[]>;
  transaction<T>(work: (transaction: Database) => Promise<T>): Promise<T>;
}

export function createDatabase(pool: Pool): Database {
  function withConnection(connection: Pool | PoolClient): Database {
    const execute = async <Row>(text: string, parameters: unknown[]): Promise<Result<Row>> => {
      const response = await connection.query(text, parameters);
      return { results: response.rows as Row[], meta: { changes: response.rowCount ?? 0 } };
    };
    function prepare(text: string, parameters: unknown[] = []): Statement {
      return {
        text,
        parameters,
        bind: (...values) => prepare(text, values),
        async first<Row>(column?: string) {
          const { results } = await execute<Record<string, unknown>>(text, parameters);
          if (!results.length) return null;
          return (column ? (results[0][column] ?? null) : results[0]) as Row | null;
        },
        all: <Row>() => execute<Row>(text, parameters),
        run: () => execute(text, parameters),
      };
    }

    const database: Database = {
      prepare,
      batch: (statements) =>
        database.transaction(async (tx) => {
          const results = [];
          for (const statement of statements)
            results.push(
              await tx
                .prepare(statement.text)
                .bind(...statement.parameters)
                .run(),
            );
          return results;
        }),
      async transaction(work) {
        if (connection !== pool) return work(database);
        const client = await pool.connect();
        try {
          await client.query('BEGIN');
          const result = await work(withConnection(client));
          await client.query('COMMIT');
          return result;
        } catch (error) {
          await client.query('ROLLBACK');
          throw error;
        } finally {
          client.release();
        }
      },
    };
    return database;
  }
  return withConnection(pool);
}
