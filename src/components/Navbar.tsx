import { useState, useRef, useEffect, useMemo } from 'react';
import { Link, NavLink, useLocation } from 'react-router-dom';
import { Menu, X, ChevronDown, Sun, Moon, Search, Home } from 'lucide-react';
import { BrandLogo } from './BrandLogo';
import { ThemeMode, applyTheme, getSavedTheme } from '../utils/theme';
import { toolCategories, allToolLinks, infoLinks } from '../data/navigation';

export function Navbar() {
  const { pathname } = useLocation();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [openDesktopMenu, setOpenDesktopMenu] = useState<string | null>(null);
  const [categorySearch, setCategorySearch] = useState('');
  const [mobileSearch, setMobileSearch] = useState('');
  const [openCategory, setOpenCategory] = useState<string>('image');
  const [theme, setTheme] = useState<ThemeMode>(() => getSavedTheme());
  const desktopNavRef = useRef<HTMLDivElement | null>(null);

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

  // Close menus whenever route changes
  useEffect(() => {
    setOpenDesktopMenu(null);
    setCategorySearch('');
    setMobileOpen(false);
  }, [pathname]);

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
    const onResize = () => {
      if (window.innerWidth >= 1024) setMobileOpen(false);
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('resize', onResize);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('resize', onResize);
    };
  }, [mobileOpen, pathname]);

  // Close desktop category dropdown on outside click/touch or Escape
  useEffect(() => {
    if (!openDesktopMenu) return;
    const handleOutside = (e: PointerEvent) => {
      if (desktopNavRef.current && !desktopNavRef.current.contains(e.target as Node)) {
        setOpenDesktopMenu(null);
        setCategorySearch('');
      }
    };
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpenDesktopMenu(null);
        setCategorySearch('');
      }
    };
    document.addEventListener('pointerdown', handleOutside);
    document.addEventListener('keydown', handleEsc);
    return () => {
      document.removeEventListener('pointerdown', handleOutside);
      document.removeEventListener('keydown', handleEsc);
    };
  }, [openDesktopMenu]);

  const handleToggleTheme = () => {
    setTheme((prev) => (prev === 'dark' ? 'light' : 'dark'));
  };

  const handleToggleDesktopCategory = (catId: string) => {
    setOpenDesktopMenu((prev) => (prev === catId ? null : catId));
    setCategorySearch('');
  };

  const searchQuery = mobileSearch.trim().toLowerCase();
  const filteredTools = useMemo(
    () =>
      searchQuery
        ? allToolLinks.filter((l) => l.label.toLowerCase().includes(searchQuery))
        : [],
    [searchQuery]
  );

  const activeCategoryId = useMemo(
    () => toolCategories.find((c) => c.links.some((l) => l.to === pathname))?.id ?? null,
    [pathname]
  );

  return (
    <>
      <header className="fixed inset-x-0 top-0 z-40 border-b border-slate-200 bg-white/95 pt-[env(safe-area-inset-top)] backdrop-blur-sm">
        <div className="mx-auto flex h-16 max-w-7xl items-center justify-between gap-4 px-4 sm:px-6 lg:px-8">
        <div className="flex min-w-0 items-center gap-6">
          <Link
            to="/"
            className="inline-flex shrink-0 items-center"
            onClick={() => setMobileOpen(false)}
            aria-label="PixWeave Home"
          >
            <BrandLogo />
          </Link>

          {/* ToolLab-style clean category dropdown nav (1024px+) */}
          <nav
            ref={desktopNavRef}
            className="hidden items-center gap-1 lg:flex"
            aria-label="Tool categories"
          >
            {toolCategories.map((cat, idx) => {
              const isOpen = openDesktopMenu === cat.id;
              const isActiveCategory = activeCategoryId === cat.id;
              const isLargeCategory = cat.links.length > 8;
              const catQuery = isOpen ? categorySearch.trim().toLowerCase() : '';
              const visibleLinks = catQuery
                ? cat.links.filter((l) => l.label.toLowerCase().includes(catQuery))
                : cat.links;
              const alignRight = idx >= toolCategories.length - 1;

              return (
                <div key={cat.id} className="relative">
                  <button
                    type="button"
                    onClick={() => handleToggleDesktopCategory(cat.id)}
                    aria-expanded={isOpen}
                    aria-haspopup="menu"
                    className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-xl px-3 py-2 text-sm font-medium transition-colors ${
                      isActiveCategory || isOpen
                        ? 'bg-indigo-50 text-indigo-700'
                        : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                    }`}
                  >
                    {cat.title}
                    <ChevronDown
                      className={`h-3.5 w-3.5 transition-transform duration-150 ${
                        isOpen ? 'rotate-180' : ''
                      }`}
                    />
                  </button>

                  {isOpen && (
                    <div
                      role="menu"
                      className={`absolute top-full z-50 mt-2 max-h-[70vh] overflow-y-auto overscroll-contain rounded-2xl border border-slate-200 bg-white p-2 shadow-xl ${
                        alignRight ? 'right-0' : 'left-0'
                      } ${isLargeCategory ? 'w-[min(420px,calc(100vw-2rem))]' : 'min-w-[230px]'}`}
                    >
                      <div className="mb-1 flex items-center justify-between px-2.5 pt-1 pb-1.5">
                        <span className="text-[11px] font-semibold tracking-wider text-slate-400 uppercase">
                          {cat.title}
                        </span>
                        <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-500">
                          {cat.links.length}
                        </span>
                      </div>

                      {isLargeCategory && (
                        <div className="relative mb-2 px-1">
                          <Search className="pointer-events-none absolute top-1/2 left-3.5 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                          <input
                            type="search"
                            value={categorySearch}
                            onChange={(e) => setCategorySearch(e.target.value)}
                            placeholder={`Search ${cat.title}...`}
                            autoFocus
                            className="w-full rounded-xl border border-slate-200 bg-slate-50 py-1.5 pr-7 pl-8 text-xs text-slate-900 outline-none focus:border-indigo-500"
                          />
                          {categorySearch && (
                            <button
                              type="button"
                              onClick={() => setCategorySearch('')}
                              className="absolute top-1/2 right-3 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                              aria-label="Clear search"
                            >
                              <X className="h-3.5 w-3.5" />
                            </button>
                          )}
                        </div>
                      )}

                      {visibleLinks.length > 0 ? (
                        <div className={isLargeCategory ? 'grid grid-cols-2 gap-1' : 'space-y-0.5'}>
                          {visibleLinks.map((link) => (
                            <NavLink
                              key={link.to}
                              to={link.to}
                              role="menuitem"
                              onClick={() => {
                                setOpenDesktopMenu(null);
                                setCategorySearch('');
                              }}
                              className={({ isActive }) =>
                                `block rounded-xl px-3 py-2 text-sm font-medium transition-colors ${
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
                      ) : (
                        <p className="py-3 text-center text-xs text-slate-500">
                          No tools match &ldquo;{categorySearch}&rdquo;
                        </p>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </nav>
        </div>

        {/* Right utility actions (Desktop) */}
        <div className="hidden items-center gap-1 lg:flex">
          {infoLinks.map((link) => (
            <NavLink
              key={link.to}
              to={link.to}
              className={({ isActive }) =>
                `whitespace-nowrap rounded-xl px-3 py-2 text-sm font-medium transition-colors ${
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
            className="ml-1 inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-slate-200 bg-slate-50 text-slate-700 transition hover:bg-slate-100 hover:text-slate-900"
            aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
            title={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
          >
            {theme === 'dark' ? <Sun className="h-4 w-4 text-amber-400" /> : <Moon className="h-4 w-4" />}
          </button>
        </div>

        {/* Phone & tablet theme + menu toggles (< 1024px) */}
        <div className="flex items-center gap-1 lg:hidden">
          <button
            type="button"
            onClick={handleToggleTheme}
            className="inline-flex h-9 w-9 items-center justify-center rounded-xl border border-slate-200 bg-slate-50 text-slate-700 transition hover:bg-slate-100"
            aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
            title={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
          >
            {theme === 'dark' ? <Sun className="h-4 w-4 text-amber-400" /> : <Moon className="h-4 w-4" />}
          </button>
          <button
            type="button"
            onClick={() => setMobileOpen((prev) => !prev)}
            className="inline-flex items-center justify-center rounded-xl p-2 text-slate-600 transition hover:bg-slate-100"
            aria-label="Toggle navigation menu"
            aria-expanded={mobileOpen}
          >
            {mobileOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
          </button>
        </div>
        </div>
      </header>

      {/* Fixed viewport backdrop & drawer (outside header so scroll position & logo never disappear) */}
      {mobileOpen && (
        <>
          <div
            aria-hidden="true"
            onClick={() => setMobileOpen(false)}
            className="fixed inset-0 top-[calc(4rem+env(safe-area-inset-top))] z-[38] touch-none bg-slate-950/25 lg:hidden"
          />
          <div className="fixed inset-x-0 top-[calc(4rem+env(safe-area-inset-top))] z-[39] max-h-[calc(100dvh-4rem-env(safe-area-inset-top))] overflow-y-auto overscroll-contain border-t border-slate-200 bg-white px-4 pt-3 pb-[calc(1rem+env(safe-area-inset-bottom))] shadow-xl lg:hidden">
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
                    const isActiveCat = activeCategoryId === cat.id;
                    return (
                      <div
                        key={cat.id}
                        className={`overflow-hidden rounded-xl border ${
                          isActiveCat
                            ? 'border-indigo-200 bg-indigo-50/50'
                            : 'border-slate-200 bg-slate-50/70'
                        }`}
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
        </>
      )}
    </>
  );
}
