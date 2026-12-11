const assert = require('node:assert/strict');
const fs = require('node:fs');
const { PGlite } = require('@electric-sql/pglite');

const proposal = fs.readFileSync('supabase/proposals/20261211_admin_finance_access.sql', 'utf8');

// Banco que reproduz a produção: finanças presas a is_podwave_finance_owner(), cargos
// protegidos por uma função de perfil que também usa a mesma checagem.
const FIXTURE = `
  CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
  CREATE SCHEMA app_security; GRANT USAGE ON SCHEMA app_security TO authenticated, anon;
  CREATE FUNCTION public.current_role_name() RETURNS text LANGUAGE sql STABLE AS
    $$ SELECT nullif(current_setting('request.test_role', true), '') $$;
  CREATE FUNCTION public.current_user_id() RETURNS text LANGUAGE sql STABLE AS
    $$ SELECT nullif(current_setting('request.test_user', true), '') $$;
  CREATE FUNCTION app_security.is_podwave_finance_owner() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER AS
    $$ SELECT public.current_role_name() = 'owner' $$;
  CREATE FUNCTION public.is_admin() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER AS
    $$ SELECT public.current_role_name() IN ('admin', 'owner') $$;

  CREATE TABLE public.manual_sales (id text PRIMARY KEY, total numeric);
  CREATE TABLE public.cash_movements (id text PRIMARY KEY, amount numeric);
  CREATE TABLE public.customer_profiles (id text PRIMARY KEY, role text);
  INSERT INTO manual_sales VALUES ('s1', 100); INSERT INTO cash_movements VALUES ('c1', 50);
  INSERT INTO customer_profiles VALUES ('u1', 'customer');
  ALTER TABLE manual_sales ENABLE ROW LEVEL SECURITY; ALTER TABLE cash_movements ENABLE ROW LEVEL SECURITY;
  ALTER TABLE customer_profiles ENABLE ROW LEVEL SECURITY;
  GRANT SELECT, INSERT, UPDATE, DELETE ON manual_sales, cash_movements, customer_profiles TO authenticated;
  CREATE POLICY "Owner finance sales" ON manual_sales FOR ALL TO authenticated
    USING (app_security.is_podwave_finance_owner()) WITH CHECK (app_security.is_podwave_finance_owner());
  CREATE POLICY "Owner read cash" ON cash_movements FOR SELECT TO authenticated
    USING (COALESCE(app_security.is_podwave_finance_owner(), false));
  -- Formato usado em customer_orders/audit_logs na produção: (SELECT fn()).
  CREATE TABLE public.customer_orders (id text PRIMARY KEY, user_id text);
  INSERT INTO customer_orders VALUES ('o1', 'u1'), ('o2', 'u2');
  ALTER TABLE customer_orders ENABLE ROW LEVEL SECURITY;
  GRANT SELECT, INSERT, UPDATE, DELETE ON customer_orders TO authenticated;
  CREATE POLICY "PodWave orders: read own or owner" ON customer_orders FOR SELECT TO authenticated
    USING (user_id = public.current_user_id() OR (SELECT app_security.is_podwave_finance_owner()));
  CREATE POLICY "PodWave orders: update owner" ON customer_orders FOR UPDATE TO authenticated
    USING ((SELECT app_security.is_podwave_finance_owner())) WITH CHECK ((SELECT app_security.is_podwave_finance_owner()));
  CREATE POLICY "Owner edits roles" ON customer_profiles FOR UPDATE TO authenticated
    USING (app_security.is_podwave_finance_owner()) WITH CHECK (app_security.is_podwave_finance_owner());
  CREATE POLICY "Everyone reads profiles" ON customer_profiles FOR SELECT TO authenticated USING (true);

  CREATE FUNCTION public.save_sale_with_stock(p_id text, p_total numeric) RETURNS text
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  BEGIN
    IF NOT COALESCE(app_security.is_podwave_finance_owner(), false) THEN
      RAISE EXCEPTION 'Acesso financeiro restrito ao proprietário.' USING ERRCODE = '42501';
    END IF;
    INSERT INTO public.manual_sales VALUES (p_id, p_total);
    RETURN p_id;
  END $$;
  GRANT EXECUTE ON FUNCTION public.save_sale_with_stock(text, numeric) TO authenticated;

  CREATE FUNCTION app_security.podwave_guard_profile_permissions() RETURNS boolean
  LANGUAGE plpgsql AS $$ BEGIN RETURN app_security.is_podwave_finance_owner(); END $$;
`;

async function main() {
  const db = new PGlite();
  try {
    await db.exec(FIXTURE);
    const as = async (who, sql) => {
      await db.exec(`SET request.test_role = '${who}'; SET ROLE authenticated;`);
      try { return (await db.query(sql)).rows; } finally { await db.exec('RESET ROLE'); }
    };
    const ids = async (who, table) => (await as(who, `SELECT id FROM ${table} ORDER BY id`)).map((r) => r.id);

    assert.deepEqual(await ids('admin', 'manual_sales'), [], 'fixture: admin is blocked before the fix');
    await assert.rejects(as('admin', `SELECT save_sale_with_stock('s2', 10)`), /restrito ao proprietário/);

    await db.exec(proposal);
    await db.exec(proposal); // idempotente

    // Admin e proprietária enxergam e gravam o fluxo de caixa; cliente continua sem nada.
    for (const who of ['owner', 'admin']) {
      assert.deepEqual(await ids(who, 'manual_sales'), ['s1']);
      assert.deepEqual(await ids(who, 'cash_movements'), ['c1']);
    }
    assert.equal((await as('admin', `SELECT save_sale_with_stock('s2', 10) AS id`))[0].id, 's2', 'admin records a sale');
    assert.deepEqual(await ids('owner', 'manual_sales'), ['s1', 's2']);
    assert.deepEqual(await ids('admin', 'manual_sales'), ['s1', 's2']);
    assert.deepEqual(await ids('customer', 'manual_sales'), []);
    assert.deepEqual(await ids('customer', 'cash_movements'), []);
    await assert.rejects(as('customer', `SELECT save_sale_with_stock('s3', 1)`), /restrito à administração/);
    await assert.rejects(as('', `SELECT save_sale_with_stock('s3', 1)`), /restrito à administração/);

    // Pedidos: admin vê e atualiza todos; cliente segue vendo só os próprios.
    await db.exec(`SET request.test_user = 'u1'`);
    assert.deepEqual(await ids('customer', 'customer_orders'), ['o1']);
    await db.exec(`SET request.test_user = ''`);
    assert.deepEqual(await ids('admin', 'customer_orders'), ['o1', 'o2']);
    assert.equal((await as('admin', `UPDATE customer_orders SET user_id = user_id WHERE id = 'o2' RETURNING id`)).length, 1);
    assert.deepEqual(await as('customer', `UPDATE customer_orders SET user_id = user_id WHERE id = 'o2' RETURNING id`), []);
    const orderQual = (await db.query(`SELECT string_agg(coalesce(qual,'') || coalesce(with_check,''), ' ') AS q FROM pg_policies WHERE tablename = 'customer_orders'`)).rows[0].q;
    assert.doesNotMatch(orderQual, /is_podwave_finance_owner/, 'call and alias both replaced');

    // Cargos continuam só com a proprietária.
    const roleUpdate = (who) => as(who, `UPDATE customer_profiles SET role = 'admin' WHERE id = 'u1' RETURNING id`);
    assert.deepEqual(await roleUpdate('admin'), [], 'admins still cannot change roles');
    const guard = (await db.query(`SELECT prosrc FROM pg_proc WHERE proname = 'podwave_guard_profile_permissions'`)).rows[0].prosrc;
    assert.match(guard, /is_podwave_finance_owner\(\)/, 'profile guard untouched');
    assert.equal((await roleUpdate('owner')).length, 1, 'owner still changes roles');

    // Backup guarda as definições originais (uma vez só, mesmo rodando duas vezes).
    const backup = (await db.query(`SELECT kind, object_name FROM app_security.finance_access_backup ORDER BY id`)).rows;
    assert.equal(backup.filter((r) => r.kind === 'policy').length, 4);
    assert.equal(backup.filter((r) => r.kind === 'function').length, 1);
    assert.ok(backup.every((r) => !/customer_profiles|profile/.test(r.object_name)));
  } finally {
    await db.close();
  }

  const missing = new PGlite();
  try {
    await missing.exec(`CREATE ROLE authenticated; CREATE ROLE service_role; CREATE SCHEMA app_security;`);
    await assert.rejects(missing.exec(proposal), /is_podwave_finance_owner\(\) não encontrada/);
  } finally { await missing.close(); }

  // Painel: a parte de clientes do Meu Negócio e o histórico de atendimentos abrem para admin.
  const ui = (f) => fs.readFileSync(f, 'utf8');
  assert.match(ui('src/components/admin/MyBusinessModule.tsx'), /if \(isAdmin\) sectionsList\.splice/);
  assert.match(ui('src/components/admin/MyBusinessModule.tsx'), /activeSection === 'clientes' && isAdmin &&/);
  assert.match(ui('src/components/admin/CustomerFinancialSection.tsx'), /if \(!isAdmin\) return/);
  assert.match(ui('src/components/admin/CustomerServiceHistory.tsx'), /if\(!isAdmin\)return null;/);
  // Configurações técnicas (dono da loja, chaves do Supabase, restaurar dados) seguem só da proprietária.
  assert.match(ui('src/components/admin/OwnerAdvancedSettings.tsx'), /if \(!isOwner\) return null;/);

  console.log('PASS: admins read and write every finance table and sale function after the proposal; customers and anonymous stay blocked; role changes and the profile guard stay owner-only; originals are backed up once; idempotent; aborts on an unexpected database; panel opens customer finances to admins while technical owner settings stay owner-only. Local PGlite only.');
}

main().catch((error) => { console.error(error); process.exit(1); });
