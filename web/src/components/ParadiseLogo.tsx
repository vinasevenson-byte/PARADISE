/**
 * Logotipo SVG original do PARADISE — Monograma "P" geométrico dentro de um hexágono
 * com traços Phantom Purple (#8954D1) e Ghost White (#E8E4EF).
 */
export function ParadiseLogo({
  size = 38,
  showText = true,
  compact = false,
}: {
  size?: number;
  showText?: boolean;
  compact?: boolean;
}) {
  return (
    <div className="inline-flex items-center gap-3 select-none">
      <svg
        width={size}
        height={size}
        viewBox="0 0 48 48"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        className="shrink-0 drop-shadow-[0_0_12px_rgba(137,84,209,0.45)]"
        aria-hidden="true"
      >
        <defs>
          <linearGradient id="paradiseHex" x1="4" y1="4" x2="44" y2="44" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#A97AF0" />
            <stop offset="55%" stopColor="#8954D1" />
            <stop offset="100%" stopColor="#4C2B84" />
          </linearGradient>
        </defs>
        {/* Hexágono externo */}
        <path
          d="M24 3L42 13.5V34.5L24 45L6 34.5V13.5L24 3Z"
          fill="#101016"
          stroke="url(#paradiseHex)"
          strokeWidth="2"
        />
        {/* Moldura geométrica interna */}
        <path
          d="M24 7.5L38 15.6V32.4L24 40.5L10 32.4V15.6L24 7.5Z"
          stroke="#30283D"
          strokeWidth="1"
        />
        {/* Monograma P geométrico */}
        <path
          d="M18.5 34V14.5H26.5C30.1 14.5 32.5 16.6 32.5 20.1C32.5 23.6 30.1 25.7 26.5 25.7H22"
          stroke="#E8E4EF"
          strokeWidth="2.6"
          strokeLinecap="square"
          strokeLinejoin="miter"
        />
        {/* Acento violeta */}
        <circle cx="25.5" cy="20.1" r="1.8" fill="#8954D1" />
      </svg>

      {showText && !compact && (
        <div className="leading-none">
          <div className="font-display text-base font-bold tracking-[0.22em] text-[#E8E4EF]">
            PARADISE
          </div>
          <div className="mt-1 font-mono text-[9px] uppercase tracking-[0.24em] text-[#948EA3]">
            BEYOND THE CODE
          </div>
        </div>
      )}
    </div>
  );
}
