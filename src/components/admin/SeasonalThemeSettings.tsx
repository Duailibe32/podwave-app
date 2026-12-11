import React, { useEffect, useState } from 'react';
import { useCatalog, isSupabaseEnvConfigured } from '../../context/CatalogContext';
import { toast } from '../../context/ToastContext';
import { saveSeasonalThemeToSupabase } from '../../services/supabase';
import {
  SEASONAL_THEME_OPTIONS,
  normalizeSeasonalTheme,
  resolveActiveSeasonalTheme,
  type SeasonalThemeConfig,
  type SeasonalThemeId,
} from '../../utils/seasonalThemes';

function formatDate(isoDay: string): string {
  const [y, m, d] = isoDay.split('-');
  return `${d}/${m}/${y}`;
}

export const SeasonalThemeSettings: React.FC = () => {
  const { settings, updateSettings } = useCatalog();
  const saved = normalizeSeasonalTheme(settings.seasonalTheme);
  const [draft, setDraft] = useState<SeasonalThemeConfig>(saved);
  const [saving, setSaving] = useState(false);

  // Quando o tema salvo chega do banco, o rascunho acompanha.
  const savedKey = JSON.stringify(saved);
  useEffect(() => {
    setDraft(JSON.parse(savedKey));
  }, [savedKey]);

  const selected = SEASONAL_THEME_OPTIONS.find((option) => option.id === draft.id) ?? SEASONAL_THEME_OPTIONS[0];
  const dirty = JSON.stringify(normalizeSeasonalTheme(draft)) !== savedKey;
  const liveTheme = resolveActiveSeasonalTheme(saved);
  const expired = saved.id !== 'none' && liveTheme === 'none';

  const pick = (id: SeasonalThemeId) => setDraft((prev) => ({ ...prev, id }));

  const handleSave = async () => {
    const next = normalizeSeasonalTheme(draft);
    setSaving(true);
    try {
      if (isSupabaseEnvConfigured) {
        const result = await saveSeasonalThemeToSupabase(next);
        if (!result.success) {
          toast.error('Não foi possível salvar o tema', result.error);
          return;
        }
      }
      updateSettings({ seasonalTheme: next });
      const label = SEASONAL_THEME_OPTIONS.find((option) => option.id === next.id)?.label ?? 'Padrão';
      toast.success(
        next.id === 'none' ? 'Loja de volta ao visual padrão' : `Tema ${label} ativado na loja`,
        'Os clientes veem a mudança ao abrir ou atualizar a página.'
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <section className="p-6 rounded-2xl bg-[#0D1022] light:bg-white border border-[#8423DA]/25 shadow-xl space-y-4 text-xs">
      <div>
        <h3 className="font-heading text-base font-bold text-white light:text-slate-900">Tema da loja</h3>
        <p className="text-[#A5A5B8]">Decore a vitrine para datas especiais. Vale para todos os clientes.</p>
      </div>

      <div role="radiogroup" aria-label="Tema da loja" className="grid gap-3 sm:grid-cols-2">
        {SEASONAL_THEME_OPTIONS.map((option) => {
          const active = draft.id === option.id;
          return (
            <button
              key={option.id}
              type="button"
              role="radio"
              aria-checked={active}
              onClick={() => pick(option.id)}
              className={`text-left p-4 rounded-xl border transition-all cursor-pointer ${
                active
                  ? 'border-[#00DFFF] bg-[#00DFFF]/10 shadow-[0_0_12px_rgba(0,223,255,0.25)]'
                  : 'border-[#8423DA]/30 bg-[#141838] light:bg-slate-100 hover:border-[#8423DA]/60'
              }`}
            >
              <span className="flex items-center gap-2 text-sm font-bold text-white light:text-slate-900">
                <span aria-hidden="true" className="text-lg">{option.emoji}</span>
                {option.label}
                {saved.id === option.id && liveTheme === option.id && (
                  <span className="ml-auto rounded-full bg-emerald-500/20 px-2 py-0.5 text-[10px] font-bold text-emerald-300">
                    No ar
                  </span>
                )}
              </span>
              <span className="mt-1 block text-[#A5A5B8]">{option.description}</span>
            </button>
          );
        })}
      </div>

      {draft.id !== 'none' && (
        <div className="space-y-3">
          <div>
            <label htmlFor="seasonal-message" className="block text-gray-300 light:text-slate-700 font-semibold mb-1">
              Frase da faixa no topo
            </label>
            <input
              id="seasonal-message"
              type="text"
              maxLength={90}
              value={draft.message ?? ''}
              placeholder={selected.defaultMessage}
              onChange={(e) => setDraft((prev) => ({ ...prev, message: e.target.value }))}
              className="w-full p-2.5 rounded-xl bg-[#141838] light:bg-slate-100 border border-[#8423DA]/30 text-white light:text-slate-900"
            />
            <p className="mt-1 text-[#A5A5B8]">Deixe em branco para usar a frase sugerida.</p>
          </div>

          <div>
            <label htmlFor="seasonal-ends" className="block text-gray-300 light:text-slate-700 font-semibold mb-1">
              Desligar sozinho depois de (opcional)
            </label>
            <input
              id="seasonal-ends"
              type="date"
              value={draft.endsOn ?? ''}
              onChange={(e) => setDraft((prev) => ({ ...prev, endsOn: e.target.value || undefined }))}
              className="w-full sm:w-56 p-2.5 rounded-xl bg-[#141838] light:bg-slate-100 border border-[#8423DA]/30 text-white light:text-slate-900"
            />
            <p className="mt-1 text-[#A5A5B8]">
              {draft.endsOn
                ? `A loja volta ao visual padrão a partir do dia seguinte a ${formatDate(draft.endsOn)}.`
                : 'Sem data: o tema fica até você trocar aqui.'}
            </p>
          </div>
        </div>
      )}

      {expired && !dirty && (
        <p className="rounded-xl border border-amber-400/30 bg-amber-400/10 p-3 text-amber-200">
          O tema {SEASONAL_THEME_OPTIONS.find((o) => o.id === saved.id)?.label} terminou em {formatDate(saved.endsOn!)} e já saiu da loja.
        </p>
      )}

      <button
        type="button"
        onClick={handleSave}
        disabled={saving || !dirty}
        className="w-full sm:w-auto px-5 py-2.5 rounded-xl font-bold text-white bg-gradient-to-r from-[#8423DA] to-[#007BFF] disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
      >
        {saving ? 'Salvando...' : dirty ? 'Salvar e aplicar na loja' : 'Tema salvo'}
      </button>
    </section>
  );
};
