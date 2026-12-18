import { DatabaseSync } from 'node:sqlite';
import { MIGRATIONS } from '../../src/adapters/store/migrations';

/**
 * Runs Salvage's real SQL on an in-memory SQLite database, so queries are executed in tests and not
 * just compared as text. It translates the few MySQL-only forms Salvage uses. SQLite isn't TiDB:
 * the limits, types and timing of Forge SQL still need the demo site.
 */
export class SqliteForge {
  private db = new DatabaseSync(':memory:');
  readonly queries: string[] = [];

  reset(): void {
    this.db.close();
    this.db = new DatabaseSync(':memory:');
    this.queries.length = 0;
    for (const { ddl } of MIGRATIONS) this.db.exec(ddl.replace(/,\s*INDEX \w+ \([^)]*\)/g, ''));
  }

  private translate(query: string): string {
    return query
      .replace(/ON DUPLICATE KEY UPDATE (.*)$/s, (_all, updates: string) => `ON CONFLICT DO UPDATE SET ${updates.replace(/VALUES\((\w+)\)/g, 'excluded.$1')}`)
      .replace(/^DELETE FROM (\w+) WHERE (.*) LIMIT (\d+)$/s, 'DELETE FROM $1 WHERE rowid IN (SELECT rowid FROM $1 WHERE $2 LIMIT $3)');
  }

  readonly sql = {
    prepare: (query: string) => {
      let params: (string | number | null)[] = [];
      const statement = {
        bindParams: (...values: (string | number | null)[]) => {
          params = values;
          return statement;
        },
        // eslint-disable-next-line @typescript-eslint/require-await -- the real API is async
        execute: async () => {
          this.queries.push(query);
          const prepared = this.db.prepare(this.translate(query));
          if (/^SELECT/i.test(query)) return { rows: prepared.all(...params) };
          return { rows: { affectedRows: Number(prepared.run(...params).changes) } };
        },
      };
      return statement;
    },
  };

  all(query: string): Record<string, unknown>[] {
    return this.db.prepare(query).all();
  }
}
