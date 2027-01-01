import { useState, useRef, useEffect, useMemo } from 'react';
import { Link, NavLink, useLocation } from 'react-router-dom';
import { Menu, X, ChevronDown, Sun, Moon, Search, Home } from 'lucide-react';
import { BrandLogo } from './BrandLogo';
import { ThemeMode, applyTheme, getSavedTheme } from '../utils/theme';

const primaryLinks = [
  { to: '/', label: 'Home' },
  { to: '/resizer', label: 'Resizer' },
  { to: '/image-to-pdf', label: 'Img to PDF' },
  { to: '/pdf-compressor', label: 'PDF Compressor' },
  { to: '/ocr', label: 'Image to Text' },
  { to: '/document-scanner', label: 'Scanner' },
];

interface ToolCategory {
  id: string;
  title: string;
  links: { to: string; label: string }[];
}

const toolCategories: ToolCategory[] = [
  {
    id: 'image',
    title: 'Image Tools',
    links: [
      { to: '/resizer', label: 'Image Resizer' },
      { to: '/cropper', label: 'Image Cropper' },
      { to: '/bg-remover', label: 'Background Remover' },
      { to: '/collage-maker', label: 'Collage Maker' },
    ],
  },
  {
    id: 'pdf',
    title: 'PDF Tools',
    links: [
      { to: '/image-to-pdf', label: 'Image to PDF' },
      { to: '/pdf-compressor', label: 'PDF Compressor' },
      { to: '/merge-pdf', label: 'Merge PDF' },
      { to: '/pdf-to-word', label: 'PDF to Word' },
      { to: '/word-to-pdf', label: 'Word to PDF' },
      { to: '/edit-pdf', label: 'Edit PDF' },
      { to: '/pdf-to-image', label: 'PDF to JPG/PNG' },
    ],
  },
  {
    id: 'ocr',
    title: 'OCR & Scanner',
    links: [
      { to: '/ocr', label: 'Image to Text (OCR)' },
      { to: '/document-scanner', label: 'Document Scanner' },
    ],
  },
  {
    id: 'zip',
    title: 'ZIP & Archives',
    links: [
      { to: '/zip-extractor', label: 'ZIP Extractor' },
      { to: '/zip-creator', label: 'ZIP Creator' },
    ],
  },
];

const allToolLinks = toolCategories.flatMap((c) => c.links);

const infoLinks = [
  { to: '/about', label: 'About' },
  { to: '/contact', label: 'Contact' },
];

export function Navbar() {
  const { pathname } = useLocation();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [mobileSearch, setMobileSearch] = useState('');
  const [desktopSearch, setDesktopSearch] = useState('');
  const [openCategory, setOpenCategory] = useState<string>('image');
  const [theme, setTheme] = useState<ThemeMode>(() => getSavedTheme());
  const dropdownRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    applyTheme(theme);
  }, [theme]);

  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key === 'pixweave-theme' && (e.newValue === 'dark' || e.newValue === 'light')) {
        setTheme(e.newValue);
      }
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);

  // Auto-expand the category holding the current route when opening mobile menu
  useEffect(() => {
    if (!mobileOpen) {
      setMobileSearch('');
      return;
    }
    const activeCat = toolCategories.find((c) => c.links.some((l) => l.to === pathname));
    if (activeCat) setOpenCategory(activeCat.id);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMobileOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKey);
    };
  }, [mobileOpen, pathname]);

  const handleToggleTheme = () => {
    setTheme((prev) => (prev === 'dark' ? 'light' : 'dark'));
  };

  useEffect(() => {
    const handleOutside = (e: MouseEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target as Node)) {
        setMoreOpen(false);
        setDesktopSearch('');
      }
    };
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setMoreOpen(false);
        setDesktopSearch('');
      }
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleEsc);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleEsc);
    };
  }, []);

  const searchQuery = mobileSearch.trim().toLowerCase();
  const filteredTools = useMemo(
    () =>
      searchQuery
        ? allToolLinks.filter((l) => l.label.toLowerCase().includes(searchQuery))
        : [],
    [searchQuery]
  );

  const desktopQuery = desktopSearch.trim().toLowerCase();
  const desktopFiltered = useMemo(
    () =>
      desktopQuery
        ? allToolLinks.filter((l) => l.label.toLowerCase().includes(desktopQuery))
        : [],
    [desktopQuery]
  );

  return (
    <header className="sticky top-0 z-40 border-b border-slate-200 bg-white/95 pt-[env(safe-area-inset-top)] backdrop-blur-sm">
      <div className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-2 px-4 sm:px-6">
        <Link
          to="/"
          className="inline-flex shrink-0 items-center"
          onClick={() => setMobileOpen(false)}
          aria-label="PixWeave Home"
        >
          <BrandLogo />
        </Link>

        {/* Clean single-row laptop/desktop nav (1024px+ so tablets never crowd!) */}
        <nav className="hidden items-center gap-0.5 lg:flex" aria-label="Main navigation">
          {primaryLinks.map((link) => (
            <NavLink
              key={link.to}
              to={link.to}
              end={link.to === '/'}
              className={({ isActive }) =>
                `whitespace-nowrap rounded-lg px-2.5 py-2 text-xs font-medium transition-colors xl:px-3 xl:text-sm ${
                  isActive
                    ? 'bg-indigo-50 text-indigo-700'
                    : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                }`
              }
            >
              {link.label}
            </NavLink>
          ))}

          {/* Categorized, searchable, bounded All Tools mega-dropdown */}
          <div className="relative" ref={dropdownRef}>
            <button
              type="button"
              onClick={() => setMoreOpen((prev) => !prev)}
              aria-expanded={moreOpen}
              className={`inline-flex items-center gap-1 whitespace-nowrap rounded-lg px-2.5 py-2 text-xs font-medium transition-colors xl:px-3 xl:text-sm ${
                moreOpen
                  ? 'bg-indigo-50 text-indigo-700'
                  : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
              }`}
            >
              All Tools
              <ChevronDown className={`h-3.5 w-3.5 transition-transform ${moreOpen ? 'rotate-180' : ''}`} />
            </button>
            {moreOpen && (
              <div className="absolute right-0 mt-2 max-h-[75vh] w-[min(520px,calc(100vw-2rem))] overflow-y-auto overscroll-contain rounded-2xl border border-slate-200 bg-white p-3.5 shadow-2xl">
                <div className="relative mb-3">
                  <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-400" />
                  <input
                    type="search"
                    value={desktopSearch}
                    onChange={(e) => setDesktopSearch(e.target.value)}
                    placeholder="Search all tools..."
                    autoFocus
                    className="w-full rounded-xl border border-slate-200 bg-slate-50 py-1.5 pr-8 pl-9 text-xs text-slate-900 outline-none focus:border-indigo-500"
                  />
                  {desktopSearch && (
                    <button
                      type="button"
                      onClick={() => setDesktopSearch('')}
                      className="absolute top-1/2 right-2.5 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                      aria-label="Clear search"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>

                {desktopQuery ? (
                  desktopFiltered.length > 0 ? (
                    <div className="grid grid-cols-2 gap-1.5">
                      {desktopFiltered.map((link) => (
                        <NavLink
                          key={link.to}
                          to={link.to}
                          onClick={() => {
                            setMoreOpen(false);
                            setDesktopSearch('');
                          }}
                          className={({ isActive }) =>
                            `rounded-lg px-3 py-2 text-xs font-medium transition ${
                              isActive
                                ? 'bg-indigo-50 text-indigo-700'
                                : 'text-slate-700 hover:bg-slate-100'
                            }`
                          }
                        >
                          {link.label}
                        </NavLink>
                      ))}
                    </div>
                  ) : (
                    <p className="py-4 text-center text-xs text-slate-500">
                      No tools match &ldquo;{desktopSearch}&rdquo;
                    </p>
                  )
                ) : (
                  <div className="grid grid-cols-2 gap-3">
                    {toolCategories.map((cat) => (
                      <div key={cat.id} className="space-y-1">
                        <p className="px-2 text-[10px] font-bold tracking-wider text-slate-400 uppercase">
                          {cat.title} ({cat.links.length})
                        </p>
                        {cat.links.map((link) => (
                          <NavLink
                            key={link.to}
                            to={link.to}
                            onClick={() => setMoreOpen(false)}
                            className={({ isActive }) =>
                              `block rounded-lg px-2.5 py-1.5 text-xs font-medium transition ${
                                isActive
                                  ? 'bg-indigo-50 text-indigo-700'
                                  : 'text-slate-700 hover:bg-slate-100 hover:text-slate-900'
                              }`
                            }
                          >
                            {link.label}
                          </NavLink>
                        ))}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>

          {infoLinks.map((link) => (
            <NavLink
              key={link.to}
              to={link.to}
              className={({ isActive }) =>
                `whitespace-nowrap rounded-lg px-2.5 py-2 text-xs font-medium transition-colors xl:px-3 xl:text-sm ${
                  isActive
                    ? 'bg-indigo-50 text-indigo-700'
                    : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                }`
              }
            >
              {link.label}
            </NavLink>
          ))}

          {/* Dark / Light Mode Toggle (Desktop) */}
          <button
            type="button"
            onClick={handleToggleTheme}
            className="ml-1 inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-slate-200 bg-slate-50 text-slate-700 transition hover:bg-slate-100 hover:text-slate-900"
            aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
            title={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
          >
            {theme === 'dark' ? <Sun className="h-4 w-4 text-amber-400" /> : <Moon className="h-4 w-4" />}
          </button>
        </nav>

        {/* Phone & tablet theme + menu toggles (< 1024px) */}
        <div className="flex items-center gap-1 lg:hidden">
          <button
            type="button"
            onClick={handleToggleTheme}
            className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-slate-200 bg-slate-50 text-slate-700 transition hover:bg-slate-100"
            aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
            title={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
          >
            {theme === 'dark' ? <Sun className="h-4 w-4 text-amber-400" /> : <Moon className="h-4 w-4" />}
          </button>
          <button
            type="button"
            onClick={() => setMobileOpen((prev) => !prev)}
            className="inline-flex items-center justify-center rounded-lg p-2 text-slate-600 transition hover:bg-slate-100"
            aria-label="Toggle navigation menu"
            aria-expanded={mobileOpen}
          >
            {mobileOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
          </button>
        </div>
      </div>

      {/* Bounded, searchable, categorized phone & tablet navigation drawer */}
      {mobileOpen && (
        <div className="max-h-[calc(100dvh-4rem-env(safe-area-inset-top))] overflow-y-auto overscroll-contain border-t border-slate-200 bg-white px-4 pt-3 pb-[calc(1rem+env(safe-area-inset-bottom))] shadow-xl lg:hidden">
          <nav className="mx-auto max-w-2xl space-y-3" aria-label="Mobile and tablet navigation">
            {/* Search tools */}
            <div className="relative">
              <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                type="search"
                value={mobileSearch}
                onChange={(e) => setMobileSearch(e.target.value)}
                placeholder="Search tools..."
                className="w-full rounded-xl border border-slate-200 bg-slate-50 py-2 pr-8 pl-9 text-sm text-slate-900 outline-none focus:border-indigo-500"
              />
              {mobileSearch && (
                <button
                  type="button"
                  onClick={() => setMobileSearch('')}
                  className="absolute top-1/2 right-2.5 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                  aria-label="Clear search"
                >
                  <X className="h-4 w-4" />
                </button>
              )}
            </div>

            {searchQuery ? (
              filteredTools.length > 0 ? (
                <div className="grid grid-cols-2 gap-1.5">
                  {filteredTools.map((link) => (
                    <NavLink
                      key={link.to}
                      to={link.to}
                      onClick={() => setMobileOpen(false)}
                      className={({ isActive }) =>
                        `rounded-xl border px-3 py-2 text-xs font-medium transition ${
                          isActive
                            ? 'border-indigo-300 bg-indigo-50 text-indigo-700'
                            : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'
                        }`
                      }
                    >
                      {link.label}
                    </NavLink>
                  ))}
                </div>
              ) : (
                <p className="py-4 text-center text-xs text-slate-500">
                  No tools match &ldquo;{mobileSearch}&rdquo;
                </p>
              )
            ) : (
              <>
                <NavLink
                  to="/"
                  end
                  onClick={() => setMobileOpen(false)}
                  className={({ isActive }) =>
                    `flex items-center gap-2 rounded-xl px-3 py-2 text-sm font-semibold transition ${
                      isActive
                        ? 'bg-indigo-50 text-indigo-700'
                        : 'text-slate-700 hover:bg-slate-100'
                    }`
                  }
                >
                  <Home className="h-4 w-4" />
                  Home
                </NavLink>

                {/* Collapsible tool categories (2-col grid when open — stays compact!) */}
                <div className="space-y-1.5">
                  {toolCategories.map((cat) => {
                    const isOpen = openCategory === cat.id;
                    return (
                      <div
                        key={cat.id}
                        className="overflow-hidden rounded-xl border border-slate-200 bg-slate-50/70"
                      >
                        <button
                          type="button"
                          onClick={() => setOpenCategory(isOpen ? '' : cat.id)}
                          aria-expanded={isOpen}
                          className="flex w-full items-center justify-between px-3.5 py-2.5 text-left text-xs font-bold text-slate-800"
                        >
                          <span className="flex items-center gap-2">
                            {cat.title}
                            <span className="rounded-full bg-slate-200 px-2 py-0.5 text-[10px] font-semibold text-slate-600">
                              {cat.links.length}
                            </span>
                          </span>
                          <ChevronDown
                            className={`h-4 w-4 text-slate-500 transition-transform ${
                              isOpen ? 'rotate-180' : ''
                            }`}
                          />
                        </button>
                        {isOpen && (
                          <div className="grid grid-cols-2 gap-1.5 border-t border-slate-200 bg-white p-2">
                            {cat.links.map((link) => (
                              <NavLink
                                key={link.to}
                                to={link.to}
                                onClick={() => setMobileOpen(false)}
                                className={({ isActive }) =>
                                  `rounded-lg px-2.5 py-2 text-xs font-medium transition ${
                                    isActive
                                      ? 'bg-indigo-50 text-indigo-700'
                                      : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                                  }`
                                }
                              >
                                {link.label}
                              </NavLink>
                            ))}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </>
            )}

            {/* Compact side-by-side info links */}
            <div className="grid grid-cols-2 gap-2 border-t border-slate-200 pt-3">
              {infoLinks.map((link) => (
                <NavLink
                  key={link.to}
                  to={link.to}
                  onClick={() => setMobileOpen(false)}
                  className={({ isActive }) =>
                    `rounded-xl border px-3 py-2 text-center text-xs font-semibold transition ${
                      isActive
                        ? 'border-indigo-300 bg-indigo-50 text-indigo-700'
                        : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'
                    }`
                  }
                >
                  {link.label}
                </NavLink>
              ))}
            </div>
          </nav>
        </div>
      )}
    </header>
  );
}
