import { useI18n } from '../lib/i18n';

export function AlponaLogo({ className = 'w-12 h-9' }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 80 56"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden="true"
    >
      {/* Center Petal */}
      <path
        d="M40 6C44.5 14 46 23 40 34C34 23 35.5 14 40 6Z"
        fill="url(#alpona_gold_fill)"
        stroke="#FBE08A"
        strokeWidth="1.1"
      />
      <path
        d="M40 12C41.8 17 42.2 22 40 29C37.8 22 38.2 17 40 12Z"
        fill="#042117"
        fillOpacity="0.65"
      />

      {/* Inner Left & Right Petals */}
      <path
        d="M36 34C27 26 23 18 23 11C29 14 35 22 37.5 31.5"
        fill="url(#alpona_gold_fill)"
        stroke="#FBE08A"
        strokeWidth="1"
        strokeLinejoin="round"
      />
      <path
        d="M44 34C53 26 57 18 57 11C51 14 45 22 42.5 31.5"
        fill="url(#alpona_gold_fill)"
        stroke="#FBE08A"
        strokeWidth="1"
        strokeLinejoin="round"
      />

      {/* Outer Swooping Petals */}
      <path
        d="M34 36C22 34 12 28 9 20C17 20 26 25 34.5 34"
        fill="url(#alpona_gold_fill)"
        stroke="#FBE08A"
        strokeWidth="1"
        strokeLinejoin="round"
      />
      <path
        d="M46 36C58 34 68 28 71 20C63 20 54 25 45.5 34"
        fill="url(#alpona_gold_fill)"
        stroke="#FBE08A"
        strokeWidth="1"
        strokeLinejoin="round"
      />

      {/* Base Flourishes */}
      <path
        d="M16 40C24 44 32 43 40 39C48 43 56 44 64 40"
        stroke="url(#alpona_gold_fill)"
        strokeWidth="1.6"
        strokeLinecap="round"
      />
      <circle cx="40" cy="45" r="2.2" fill="#F5C451" />
      <circle cx="31" cy="44" r="1.3" fill="#F5C451" />
      <circle cx="49" cy="44" r="1.3" fill="#F5C451" />

      <defs>
        <linearGradient id="alpona_gold_fill" x1="12" y1="6" x2="68" y2="46" gradientUnits="userSpaceOnUse">
          <stop stopColor="#FDE68A" />
          <stop offset="0.5" stopColor="#F5C451" />
          <stop offset="1" stopColor="#B45309" />
        </linearGradient>
      </defs>
    </svg>
  );
}

export function AlponaPromoCard({ onClick }: { onClick?: () => void }) {
  const { t } = useI18n();
  return (
    <button
      type="button"
      onClick={onClick}
      className="w-full text-center rounded-2xl p-3.5 relative overflow-hidden border border-[#d4af37]/40 bg-gradient-to-b from-[#0b2b1e]/90 via-[#072016]/95 to-[#04140d] shadow-lg group cursor-pointer transition-transform duration-150 hover:scale-[1.01]"
    >
      {/* Subtle gold radial top glow */}
      <div
        className="absolute inset-x-0 top-0 h-20 pointer-events-none opacity-45"
        style={{
          background: 'radial-gradient(circle at 50% 25%, rgba(245, 196, 81, 0.25), transparent 70%)',
        }}
      />

      {/* Golden Three-Piece Dress Line Art */}
      <svg
        viewBox="0 0 80 74"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        className="w-16 h-14 mx-auto mb-1.5 relative z-10"
        aria-hidden="true"
      >
        <path
          d="M32 10C34 13.5 37 15 40 15C43 15 46 13.5 48 10L56 15L61 32L53 34L49 23L48 33L56 64C46 67 34 67 24 64L32 33L31 23L27 34L19 32L24 15L32 10Z"
          stroke="url(#dress_gold)"
          strokeWidth="1.5"
          strokeLinejoin="round"
          fill="rgba(245, 196, 81, 0.08)"
        />
        <path
          d="M35 16V26M45 16V26M34 22H46M32 33H48"
          stroke="url(#dress_gold)"
          strokeWidth="1.2"
          strokeLinecap="round"
        />
        <path
          d="M27 58C35 61 45 61 53 58"
          stroke="url(#dress_gold)"
          strokeWidth="1.2"
          strokeLinecap="round"
        />
        <path
          d="M17 20C14 34 15 48 22 57M63 20C66 34 65 48 58 57"
          stroke="url(#dress_gold)"
          strokeWidth="1.1"
          strokeLinecap="round"
          strokeDasharray="2 2"
        />
        <defs>
          <linearGradient id="dress_gold" x1="18" y1="10" x2="60" y2="66" gradientUnits="userSpaceOnUse">
            <stop stopColor="#FDE68A" />
            <stop offset="0.55" stopColor="#F5C451" />
            <stop offset="1" stopColor="#CA8A04" />
          </linearGradient>
        </defs>
      </svg>

      <div className="relative z-10">
        <div className="text-base font-bold text-[#F5C451] tracking-tight leading-tight">
          {t('আলপনা থ্রিপিছ', 'Alpona Three-Piece')}
        </div>
        <div className="text-[11px] text-emerald-100/80 mt-0.5">
          {t('থ্রিপিস এর রাজ্য', 'World of Three-Piece')}
        </div>
      </div>

      {/* Bottom curved golden ribbon accent */}
      <div
        className="absolute inset-x-0 bottom-0 h-2.5 pointer-events-none"
        style={{
          background:
            'linear-gradient(90deg, transparent 5%, rgba(212, 175, 55, 0.75) 50%, transparent 95%)',
          clipPath: 'ellipse(60% 100% at 50% 100%)',
        }}
      />
    </button>
  );
}
