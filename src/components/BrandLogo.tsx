interface BrandLogoProps {
  size?: 'sm' | 'md';
}

export function BrandLogo({ size = 'md' }: BrandLogoProps) {
  const iconDim = size === 'sm' ? 'h-8 w-8' : 'h-9 w-9';
  const textSize = size === 'sm' ? 'text-lg' : 'text-xl';

  return (
    <span className="group inline-flex items-center gap-2.5 select-none">
      {/* Custom woven pixel mark */}
      <span
        className={`relative flex ${iconDim} items-center justify-center rounded-xl bg-gradient-to-br from-indigo-600 via-violet-600 to-fuchsia-600 p-1.5 shadow-sm shadow-indigo-600/25 transition-transform duration-300 group-hover:scale-105`}
      >
        <svg
          viewBox="0 0 32 32"
          fill="none"
          xmlns="http://www.w3.org/2000/svg"
          className="h-full w-full"
          aria-hidden="true"
        >
          {/* Interlocking woven ribbons */}
          <rect
            x="4"
            y="6"
            width="16"
            height="8"
            rx="4"
            fill="white"
            fillOpacity="0.95"
          />
          <rect
            x="12"
            y="18"
            width="16"
            height="8"
            rx="4"
            fill="white"
            fillOpacity="0.95"
          />
          <rect
            x="18"
            y="4"
            width="8"
            height="16"
            rx="4"
            fill="white"
            fillOpacity="0.65"
          />
          <rect
            x="6"
            y="12"
            width="8"
            height="16"
            rx="4"
            fill="white"
            fillOpacity="0.75"
          />
          {/* Subtle weave spark dot */}
          <circle cx="16" cy="16" r="2.2" fill="#e879f9" />
        </svg>
      </span>

      {/* Stylish dual-tone wordmark */}
      <span
        className={`${textSize} leading-none font-bold tracking-tight`}
        style={{ fontFamily: "'Space Grotesk', 'Inter', sans-serif" }}
      >
        <span className="text-slate-900 dark:text-white">Pix</span>
        <span className="bg-gradient-to-r from-indigo-600 via-violet-600 to-fuchsia-600 bg-clip-text text-transparent">
          Weave
        </span>
      </span>
    </span>
  );
}
