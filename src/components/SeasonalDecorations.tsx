import React, { useEffect } from 'react';
import { useCatalog } from '../context/CatalogContext';
import { resolveActiveSeasonalTheme, seasonalThemeMessage, type SeasonalThemeId } from '../utils/seasonalThemes';

export function useActiveSeasonalTheme(): SeasonalThemeId {
  const { settings } = useCatalog();
  return resolveActiveSeasonalTheme(settings.seasonalTheme);
}

// Posições fixas (sem Math.random) para a neve não "pular" a cada renderização.
const SNOWFLAKES = Array.from({ length: 26 }, (_, i) => ({
  left: (i * 37 + 11) % 100,
  size: 3 + ((i * 7) % 5),
  duration: 9 + ((i * 13) % 9),
  delay: -((i * 29) % 17),
  drift: ((i % 2 === 0 ? 1 : -1) * (10 + ((i * 11) % 24))),
  glyph: i % 5 === 0,
}));

const BULB_COLORS = ['#EF4444', '#FACC15', '#22C55E', '#38BDF8', '#F472B6'];

/** Marca o <html> com o tema ativo para que o CSS sazonal possa reagir a ele. */
export const SeasonalThemeRoot: React.FC = () => {
  const theme = useActiveSeasonalTheme();
  useEffect(() => {
    const root = document.documentElement;
    if (theme === 'none') delete root.dataset.season;
    else root.dataset.season = theme;
    return () => {
      delete root.dataset.season;
    };
  }, [theme]);
  return null;
};

export const Snowfall: React.FC = () => {
  const theme = useActiveSeasonalTheme();
  if (theme !== 'christmas') return null;
  return (
    <div aria-hidden="true" className="pw-snowfall">
      {SNOWFLAKES.map((flake, i) => (
        <span
          key={i}
          className={flake.glyph ? 'pw-snowflake pw-snowflake--glyph' : 'pw-snowflake'}
          style={{
            left: `${flake.left}%`,
            width: flake.glyph ? undefined : flake.size,
            height: flake.glyph ? undefined : flake.size,
            fontSize: flake.glyph ? flake.size * 3 : undefined,
            animationDuration: `${flake.duration}s`,
            animationDelay: `${flake.delay}s`,
            ['--pw-drift' as string]: `${flake.drift}px`,
          }}
        >
          {flake.glyph ? '❄' : null}
        </span>
      ))}
    </div>
  );
};

export const ChristmasLights: React.FC<{ className?: string }> = ({ className = '' }) => (
  <div aria-hidden="true" className={`pw-lights ${className}`}>
    {Array.from({ length: 28 }, (_, i) => (
      <span
        key={i}
        className="pw-bulb"
        style={{
          ['--pw-bulb' as string]: BULB_COLORS[i % BULB_COLORS.length],
          animationDelay: `${(i % 4) * 0.35}s`,
        }}
      />
    ))}
  </div>
);

/** Faixa festiva logo abaixo do cabeçalho. */
export const SeasonalStrip: React.FC = () => {
  const { settings } = useCatalog();
  const theme = useActiveSeasonalTheme();
  if (theme !== 'christmas') return null;
  const message = seasonalThemeMessage(settings.seasonalTheme);
  return (
    <div className="relative overflow-hidden border-b border-[#EF4444]/30 bg-gradient-to-r from-[#7F1D1D] via-[#14532D] to-[#7F1D1D]">
      <ChristmasLights className="absolute inset-x-0 top-0" />
      <p className="relative mx-auto max-w-7xl px-4 pb-2 pt-4 text-center text-xs font-bold text-white sm:text-sm">
        <span aria-hidden="true">🎄 </span>
        {message}
        <span aria-hidden="true"> 🎅</span>
      </p>
    </div>
  );
};

/** Gorro de Papai Noel sobre o logo do cabeçalho. */
export const SeasonalLogoHat: React.FC = () => {
  const theme = useActiveSeasonalTheme();
  if (theme !== 'christmas') return null;
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 64 52"
      className="pointer-events-none absolute -right-3 -top-5 h-8 w-10 rotate-[18deg] drop-shadow-[0_2px_4px_rgba(0,0,0,0.5)]"
    >
      <path d="M8 40 C14 16 32 4 50 10 C56 12 58 22 56 30 L50 26 C46 20 38 20 34 24 Z" fill="#DC2626" />
      <path d="M8 40 C14 16 32 4 50 10 C44 12 36 18 30 30 Z" fill="#EF4444" />
      <rect x="2" y="36" width="44" height="12" rx="6" fill="#F8FAFC" />
      <circle cx="56" cy="32" r="7" fill="#F8FAFC" />
    </svg>
  );
};
