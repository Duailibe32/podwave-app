const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const { transformSync } = require('esbuild');

// Objetos criados dentro do vm têm outro Object.prototype; compara pelo conteúdo.
const same = (actual, expected, msg) => assert.deepEqual(JSON.parse(JSON.stringify(actual)), expected, msg);

function load(path, extra = {}) {
  const module = { exports: {} };
  const code = transformSync(fs.readFileSync(path, 'utf8'), { loader: 'tsx', format: 'cjs' }).code;
  vm.runInNewContext(code, { module, exports: module.exports, require: (name) => extra[name] || require(name) });
  return module.exports;
}

const themes = load('src/utils/seasonalThemes.ts');
const { normalizeSeasonalTheme: norm, parseSeasonalThemeJson: parse, resolveActiveSeasonalTheme: resolve, seasonalThemeMessage: message } = themes;

// Dados inválidos ou ausentes nunca decoram a loja.
for (const bad of [undefined, null, 'x', 42, {}, { id: 'halloween' }, { id: 'none', message: 'oi' }]) {
  same(norm(bad), { id: 'none' });
}
same(parse('not json'), { id: 'none' });
same(parse(''), { id: 'none' });
same(parse(null), { id: 'none' });
same(norm({ id: 'christmas', message: '  Boas festas  ', endsOn: '2026-12-26', extra: 1 }),
  { id: 'christmas', message: 'Boas festas', endsOn: '2026-12-26' });
assert.equal(norm({ id: 'christmas', message: 'x'.repeat(200) }).message.length, 90);
same(norm({ id: 'christmas', endsOn: '26/12/2026' }), { id: 'christmas' }, 'malformed dates are dropped');

// Data de término: vale até o fim do dia escolhido (horário local).
const cfg = { id: 'christmas', endsOn: '2026-12-26' };
assert.equal(resolve(cfg, new Date(2026, 11, 11, 12)), 'christmas');
assert.equal(resolve(cfg, new Date(2026, 11, 26, 23, 59)), 'christmas');
assert.equal(resolve(cfg, new Date(2026, 11, 27, 0, 1)), 'none');
assert.equal(resolve({ id: 'christmas' }, new Date(2030, 0, 1)), 'christmas');
assert.equal(resolve(undefined), 'none');
assert.match(message({ id: 'christmas' }), /Feliz Natal/);
assert.equal(message({ id: 'christmas', message: 'Promo de Natal' }), 'Promo de Natal');

// Vitrine: decorações aparecem só com o tema ativo.
let settings = {};
const deco = load('src/components/SeasonalDecorations.tsx', {
  '../context/CatalogContext': { useCatalog: () => ({ settings }) },
  '../utils/seasonalThemes': themes,
});
const render = (c) => renderToStaticMarkup(React.createElement(c));
for (const c of [deco.SeasonalStrip, deco.Snowfall, deco.SeasonalLogoHat]) assert.equal(render(c), '');
settings = { seasonalTheme: { id: 'christmas', message: 'Boas festas, galera!' } };
assert.match(render(deco.SeasonalStrip), /Boas festas, galera!/);
assert.match(render(deco.Snowfall), /pw-snowfall/);
assert.match(render(deco.Snowfall), /aria-hidden="true"/);
assert.match(render(deco.SeasonalLogoHat), /<svg/);
settings = { seasonalTheme: { id: 'christmas', endsOn: '2000-01-01' } };
assert.equal(render(deco.SeasonalStrip), '', 'expired theme is hidden');

// Banco: a linha do tema é lida, salva e não é confundida com a linha principal.
const service = fs.readFileSync('src/services/supabase.ts', 'utf8');
assert.match(service, /r\.id !== 'promotions_config' && r\.id !== SEASONAL_THEME_ROW_ID/);
assert.match(service, /seasonalTheme: parseSeasonalThemeJson\(themeRow\?\.legal_notice\)/);
assert.match(service, /legal_notice: JSON\.stringify\(normalizeSeasonalTheme\(config\)\)/);
assert.equal(themes.SEASONAL_THEME_ROW_ID, 'theme_config');

const app = fs.readFileSync('src/App.tsx', 'utf8');
assert.match(app, /<SeasonalStrip \/>/);
assert.match(app, /<Snowfall \/>/);
assert.match(fs.readFileSync('src/components/Header.tsx', 'utf8'), /<SeasonalLogoHat \/>/);
assert.match(fs.readFileSync('src/components/admin/AdminPanel.tsx', 'utf8'), /<SeasonalThemeSettings \/>/);
const css = fs.readFileSync('src/index.css', 'utf8');
assert.match(css, /prefers-reduced-motion: reduce\)\s*\{\s*\.pw-snowfall \{ display: none; \}/, 'snow respects reduced motion');
assert.match(css, /\.pw-snowfall \{[^}]*pointer-events: none/, 'snow never blocks taps');

console.log('PASS: seasonal theme config is validated, expires after its end date, decorations render only while active, theme row is stored apart from the main settings row, snow respects reduced motion and never blocks taps.');
