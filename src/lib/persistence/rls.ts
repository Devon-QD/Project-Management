import type { Queryable } from "@/lib/persistence/db";

const q = (id: string) => `"${id.replace(/"/g, '""')}"`;

/**
 * Office Postgres tenancy: `current_org_id()` reads GUC `app.current_org_id`.
 * Unset GUC (boot, snapshot reload, background flush) sees every row so the
 * RAM cache can stay a full write-through. A request flush that knows the
 * actor sets the GUC and can only write that org (plus null-org rows).
 */
export async function setOrgGuc(tx: Queryable, orgId?: string | null) {
  if (!orgId) return;
  await tx.query("SELECT set_config('app.current_org_id', $1, true)", [orgId]);
}

export async function applyOrgRls(db: Queryable, force: boolean) {
  await db.query(`
    CREATE OR REPLACE FUNCTION current_org_id()
    RETURNS text
    LANGUAGE sql
    STABLE
    AS $$
      SELECT NULLIF(current_setting('app.current_org_id', true), '')
    $$
  `);
  const tables = await db.query<{ table_name: string }>(
    `SELECT table_name
       FROM information_schema.columns
      WHERE table_schema = 'public' AND column_name = 'org_id'
      GROUP BY table_name
      ORDER BY table_name`
  );
  const existing = new Set(
    (
      await db.query<{ tablename: string }>(
        `SELECT tablename FROM pg_policies WHERE policyname = 'org_isolation'`
      )
    ).rows.map((r) => r.tablename)
  );
  for (const { table_name } of tables.rows) {
    const t = q(table_name);
    await db.query(`ALTER TABLE ${t} ENABLE ROW LEVEL SECURITY`);
    if (force) {
      await db.query(`ALTER TABLE ${t} FORCE ROW LEVEL SECURITY`);
    }
    if (existing.has(table_name)) continue;
    await db.query(`
      CREATE POLICY org_isolation ON ${t}
      USING (
        current_org_id() IS NULL
        OR org_id IS NULL
        OR org_id = current_org_id()
      )
      WITH CHECK (
        current_org_id() IS NULL
        OR org_id IS NULL
        OR org_id = current_org_id()
      )
    `);
  }
}
