// Temas sazonais da vitrine. O tema escolhido no painel fica salvo na linha
// "theme_config" de public.store_settings (JSON em legal_notice), que a vitrine
// já lê junto com as outras configurações da loja.

export type SeasonalThemeId = 'none' | 'christmas';

export interface SeasonalThemeConfig {
  id: SeasonalThemeId;
  /** Frase da faixa festiva no topo da loja. */
  message?: string;
  /** Último dia do tema (AAAA-MM-DD). Depois dele a loja volta ao visual padrão sozinha. */
  endsOn?: string;
}

export interface SeasonalThemeOption {
  id: SeasonalThemeId;
  label: string;
  emoji: string;
  description: string;
  defaultMessage: string;
}

export const SEASONAL_THEME_OPTIONS: SeasonalThemeOption[] = [
  {
    id: 'none',
    label: 'Padrão',
    emoji: '⚡',
    description: 'Visual de sempre da PodWave, sem decoração.',
    defaultMessage: '',
  },
  {
    id: 'christmas',
    label: 'Natal',
    emoji: '🎄',
    description: 'Neve caindo, gorro no logo, pisca-pisca e faixa de boas festas.',
    defaultMessage: 'Feliz Natal! Peça hoje e receba em 10 a 20 min 🎁',
  },
];

export const SEASONAL_THEME_ROW_ID = 'theme_config';
export const DEFAULT_SEASONAL_THEME: SeasonalThemeConfig = { id: 'none' };

const MAX_MESSAGE_LENGTH = 90;
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

export function normalizeSeasonalTheme(raw: unknown): SeasonalThemeConfig {
  if (!raw || typeof raw !== 'object') return DEFAULT_SEASONAL_THEME;
  const value = raw as Record<string, unknown>;
  const id = SEASONAL_THEME_OPTIONS.some((option) => option.id === value.id) ? (value.id as SeasonalThemeId) : 'none';
  if (id === 'none') return DEFAULT_SEASONAL_THEME;
  const message = typeof value.message === 'string' ? value.message.trim().slice(0, MAX_MESSAGE_LENGTH) : '';
  const endsOn = typeof value.endsOn === 'string' && DATE_PATTERN.test(value.endsOn) ? value.endsOn : undefined;
  return { id, ...(message ? { message } : {}), ...(endsOn ? { endsOn } : {}) };
}

export function parseSeasonalThemeJson(json: unknown): SeasonalThemeConfig {
  if (typeof json !== 'string' || !json.trim()) return DEFAULT_SEASONAL_THEME;
  try {
    return normalizeSeasonalTheme(JSON.parse(json));
  } catch {
    return DEFAULT_SEASONAL_THEME;
  }
}

function localDateKey(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** Tema que a vitrine deve mostrar agora, já considerando a data de término. */
export function resolveActiveSeasonalTheme(config: SeasonalThemeConfig | undefined, now: Date = new Date()): SeasonalThemeId {
  const normalized = normalizeSeasonalTheme(config);
  if (normalized.id === 'none') return 'none';
  if (normalized.endsOn && localDateKey(now) > normalized.endsOn) return 'none';
  return normalized.id;
}

export function seasonalThemeMessage(config: SeasonalThemeConfig | undefined): string {
  const normalized = normalizeSeasonalTheme(config);
  if (normalized.message) return normalized.message;
  return SEASONAL_THEME_OPTIONS.find((option) => option.id === normalized.id)?.defaultMessage ?? '';
}
