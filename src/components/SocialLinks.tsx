interface SocialLinksProps {
  size?: 'sm' | 'md';
  showLabels?: boolean;
  className?: string;
}

export const SOCIAL_PROFILES = [
  {
    name: 'Instagram',
    handle: '@hashtag_speedy',
    href: 'https://www.instagram.com/hashtag_speedy',
    hoverClass: 'hover:border-pink-300 hover:bg-pink-50 hover:text-pink-600',
    icon: (className: string) => (
      <svg
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        className={className}
        aria-hidden="true"
      >
        <rect width="20" height="20" x="2" y="2" rx="5" ry="5" />
        <path d="M16 11.37A4 4 0 1 1 12.63 8 4 4 0 0 1 16 11.37z" />
        <line x1="17.5" x2="17.51" y1="6.5" y2="6.5" />
      </svg>
    ),
  },
  {
    name: 'LinkedIn',
    handle: 'Miraj Miah',
    href: 'https://www.linkedin.com/in/miraj-miah-3b30a82a2/',
    hoverClass: 'hover:border-blue-300 hover:bg-blue-50 hover:text-blue-600',
    icon: (className: string) => (
      <svg
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        className={className}
        aria-hidden="true"
      >
        <path d="M16 8a6 6 0 0 1 6 6v7h-4v-7a2 2 0 0 0-2-2 2 2 0 0 0-2 2v7h-4v-7a6 6 0 0 1 6-6z" />
        <rect width="4" height="12" x="2" y="9" />
        <circle cx="4" cy="4" r="2" />
      </svg>
    ),
  },
  {
    name: 'GitHub',
    handle: '@mirajmiah',
    href: 'https://github.com/mirajmiah',
    hoverClass: 'hover:border-slate-400 hover:bg-slate-100 hover:text-slate-900',
    icon: (className: string) => (
      <svg
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        className={className}
        aria-hidden="true"
      >
        <path d="M15 22v-4a4.8 4.8 0 0 0-1-3.5c3 0 6-2 6-5.5.08-1.25-.27-2.48-1-3.5.28-1.15.28-2.35 0-3.5 0 0-1 0-3 1.5-2.64-.5-5.36-.5-8 0C6 2 5 2 5 2c-.3 1.15-.3 2.35 0 3.5A5.403 5.403 0 0 0 4 9c0 3.5 3 5.5 6 5.5-.39.49-.68 1.05-.85 1.65-.17.6-.22 1.23-.15 1.85v4" />
        <path d="M9 18c-4.51 2-5-2-7-2" />
      </svg>
    ),
  },
];

export function SocialLinks({ size = 'md', showLabels = false, className = '' }: SocialLinksProps) {
  const iconClass = size === 'sm' ? 'h-4 w-4' : 'h-4.5 w-4.5';
  const paddingClass = showLabels
    ? size === 'sm'
      ? 'px-3 py-1.5 text-xs'
      : 'px-3.5 py-2 text-xs'
    : size === 'sm'
    ? 'h-8 w-8'
    : 'h-9 w-9';

  return (
    <div className={`flex flex-wrap items-center gap-2 ${className}`}>
      {SOCIAL_PROFILES.map((profile) => (
        <a
          key={profile.name}
          href={profile.href}
          target="_blank"
          rel="noopener noreferrer"
          aria-label={`${profile.name} (${profile.handle})`}
          title={`${profile.name} — ${profile.handle}`}
          className={`inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-white font-medium text-slate-600 transition ${paddingClass} ${profile.hoverClass}`}
        >
          {profile.icon(iconClass)}
          {showLabels && <span>{profile.name}</span>}
        </a>
      ))}
    </div>
  );
}
