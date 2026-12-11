-- Fluxo de caixa liberado para todo administrador (cargo admin), não só para a proprietária.
--
-- Antes: as tabelas financeiras (vendas, despesas, compras, caixa, saldos, contas a pagar e
-- receber, histórico de atendimentos, auditoria) e as funções que gravam vendas usavam
-- app_security.is_podwave_finance_owner(), que só libera a proprietária. Um admin abria
-- "Meu Negócio" e via tudo zerado, e a Central de Pedidos não conseguia cruzar os pedidos
-- com as vendas pagas.
--
-- Depois:
--   * Nova função app_security.can_access_podwave_finance(): proprietária OU admin.
--   * Toda política e toda função que usava is_podwave_finance_owner() passa a usar a nova
--     função, EXCETO o que protege perfis e cargos (customer_profiles, store_settings e
--     funções com "profile" no nome). Só a proprietária continua podendo promover alguém
--     a admin, mudar desconto VIP ou trocar o dono da loja.
--   * Antes de alterar, cada definição original é guardada em
--     app_security.finance_access_backup (para desfazer, se precisar).
--
-- Versão 3 (11/12/2026). Pode rodar mais de uma vez: na segunda não há mais nada para trocar.
BEGIN;

DO $$
DECLARE
  admin_check text;
BEGIN
  IF to_regprocedure('app_security.is_podwave_finance_owner()') IS NULL THEN
    RAISE EXCEPTION 'app_security.is_podwave_finance_owner() não encontrada. Nada foi alterado.';
  END IF;
  IF to_regprocedure('public.is_admin()') IS NOT NULL THEN
    admin_check := 'public.is_admin()';
  ELSIF to_regprocedure('app_security.is_admin()') IS NOT NULL THEN
    admin_check := 'app_security.is_admin()';
  ELSE
    RAISE EXCEPTION 'Nenhuma função is_admin() encontrada (public ou app_security). Nada foi alterado.';
  END IF;

  EXECUTE format($f$
    CREATE OR REPLACE FUNCTION app_security.can_access_podwave_finance()
    RETURNS boolean
    LANGUAGE sql
    STABLE
    SECURITY DEFINER
    SET search_path = pg_catalog, public
    AS 'SELECT COALESCE(app_security.is_podwave_finance_owner(), false) OR COALESCE(%s, false)'
  $f$, admin_check);
END $$;

REVOKE ALL ON FUNCTION app_security.can_access_podwave_finance() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_security.can_access_podwave_finance() TO authenticated, service_role;

CREATE TABLE IF NOT EXISTS app_security.finance_access_backup (
  id bigserial PRIMARY KEY,
  kind text NOT NULL,
  object_name text NOT NULL,
  original_definition text NOT NULL,
  saved_at timestamptz NOT NULL DEFAULT now()
);
REVOKE ALL ON app_security.finance_access_backup FROM PUBLIC;

-- Políticas de linha (RLS)
DO $$
DECLARE
  p record;
  new_qual text;
  new_check text;
  role_list text;
  stmt text;
  changed int := 0;
BEGIN
  FOR p IN
    SELECT * FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename NOT IN ('customer_profiles', 'store_settings')
      AND (coalesce(qual, '') ~ 'is_podwave_finance_owner\s*\(' OR coalesce(with_check, '') ~ 'is_podwave_finance_owner\s*\(')
  LOOP
    -- Regras no formato (SELECT fn()) voltam do Postgres como
    -- "( SELECT app_security.is_podwave_finance_owner() AS is_podwave_finance_owner)":
    -- troca a chamada (com ou sem espaços) e também o apelido.
    new_qual := regexp_replace(regexp_replace(p.qual, 'AS is_podwave_finance_owner\M', 'AS can_access_podwave_finance', 'g'),
                               'is_podwave_finance_owner\s*\(\s*\)', 'can_access_podwave_finance()', 'g');
    new_check := regexp_replace(regexp_replace(p.with_check, 'AS is_podwave_finance_owner\M', 'AS can_access_podwave_finance', 'g'),
                                'is_podwave_finance_owner\s*\(\s*\)', 'can_access_podwave_finance()', 'g');
    SELECT string_agg(quote_ident(r), ', ') INTO role_list FROM unnest(p.roles) AS r;

    stmt := format('CREATE POLICY %I ON %I.%I AS %s FOR %s TO %s',
      p.policyname, p.schemaname, p.tablename, p.permissive, p.cmd, role_list);
    IF new_qual IS NOT NULL THEN stmt := stmt || format(' USING (%s)', new_qual); END IF;
    IF new_check IS NOT NULL THEN stmt := stmt || format(' WITH CHECK (%s)', new_check); END IF;

    INSERT INTO app_security.finance_access_backup(kind, object_name, original_definition)
    VALUES ('policy', format('%I.%I / %s', p.schemaname, p.tablename, p.policyname),
            concat_ws(' | ', 'cmd=' || p.cmd, 'roles=' || role_list, 'using=' || p.qual, 'check=' || p.with_check));

    EXECUTE format('DROP POLICY %I ON %I.%I', p.policyname, p.schemaname, p.tablename);
    EXECUTE stmt;
    changed := changed + 1;
    RAISE NOTICE 'Política liberada para admin: %.% / %', p.schemaname, p.tablename, p.policyname;
  END LOOP;
  RAISE NOTICE 'Políticas alteradas: %', changed;
END $$;

-- Funções (gravar venda, histórico de atendimento, auditoria...)
DO $$
DECLARE
  f record;
  def text;
  changed int := 0;
BEGIN
  FOR f IN
    SELECT p.oid, n.nspname, p.proname
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname IN ('public', 'app_security')
      AND p.prokind = 'f'
      AND p.prosrc ~ 'is_podwave_finance_owner\s*\('
      AND p.proname NOT IN ('is_podwave_finance_owner', 'can_access_podwave_finance')
      AND p.proname NOT ILIKE '%profile%'
  LOOP
    def := pg_get_functiondef(f.oid);
    INSERT INTO app_security.finance_access_backup(kind, object_name, original_definition)
    VALUES ('function', format('%I.%I', f.nspname, f.proname), def);

    def := regexp_replace(def, 'is_podwave_finance_owner\s*\(\s*\)', 'can_access_podwave_finance()', 'g');
    def := replace(def, 'restrito ao proprietário', 'restrito à administração');
    def := replace(def, 'restrita ao proprietário', 'restrita à administração');
    EXECUTE def;
    changed := changed + 1;
    RAISE NOTICE 'Função liberada para admin: %.%', f.nspname, f.proname;
  END LOOP;
  RAISE NOTICE 'Funções alteradas: %', changed;
END $$;

-- Verificação: nada financeiro pode continuar preso só à proprietária.
DO $$
DECLARE
  leftovers text;
BEGIN
  SELECT string_agg(x, ', ') INTO leftovers FROM (
    SELECT format('política %s.%s [%s]', tablename, policyname, left(coalesce(qual, with_check), 200)) AS x FROM pg_policies
    WHERE schemaname = 'public' AND tablename NOT IN ('customer_profiles', 'store_settings')
      AND (coalesce(qual, '') ~ 'is_podwave_finance_owner\s*\(' OR coalesce(with_check, '') ~ 'is_podwave_finance_owner\s*\(')
    UNION ALL
    SELECT format('função %s.%s', n.nspname, p.proname) FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname IN ('public', 'app_security') AND p.prokind = 'f'
      AND p.prosrc ~ 'is_podwave_finance_owner\s*\('
      AND p.proname NOT IN ('is_podwave_finance_owner', 'can_access_podwave_finance')
      AND p.proname NOT ILIKE '%profile%'
  ) s;
  IF leftovers IS NOT NULL THEN
    RAISE EXCEPTION '[v3] Ainda restrito à proprietária: %. Nada foi alterado.', leftovers;
  END IF;
END $$;

COMMIT;

-- Resumo do que foi liberado (aparece na aba Results do SQL Editor).
SELECT kind AS tipo, object_name AS objeto, saved_at AS quando
FROM app_security.finance_access_backup
ORDER BY id DESC
LIMIT 50;
