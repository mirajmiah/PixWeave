import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, NavLink, useLocation } from 'react-router-dom';
import { ChevronDown, Search, X } from 'lucide-react';
import { findRouteBreadcrumb } from '../data/navigation';

export function Breadcrumb() {
  const { pathname } = useLocation();
  const crumb = findRouteBreadcrumb(pathname);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const menuRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    setOpen(false);
    setQuery('');
  }, [pathname]);

  useEffect(() => {
    if (!open) return;
    const handlePointerDown = (e: PointerEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setOpen(false);
        setQuery('');
      }
    };
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
        setQuery('');
      }
    };
    document.addEventListener('pointerdown', handlePointerDown);
    document.addEventListener('keydown', handleEsc);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
      document.removeEventListener('keydown', handleEsc);
    };
  }, [open]);

  const category = crumb?.category;
  const isLargeCategory = (category?.links.length ?? 0) > 8;
  const normalizedQuery = query.trim().toLowerCase();

  const visibleLinks = useMemo(() => {
    if (!category) return [];
    return normalizedQuery
      ? category.links.filter((link) => link.label.toLowerCase().includes(normalizedQuery))
      : category.links;
  }, [category, normalizedQuery]);

  if (!crumb) return null;

  return (
    <nav
      ref={menuRef}
      aria-label="Breadcrumb"
      className="relative mx-auto w-full max-w-7xl px-4 pt-4 pb-0 sm:px-6 lg:px-8"
    >
      <ol className="flex flex-wrap items-center gap-x-1.5 gap-y-1 text-xs sm:text-sm">
        <li>
          <Link
            to="/"
            className="rounded-lg px-1 py-1 text-slate-500 transition-colors hover:bg-slate-200/70 hover:text-indigo-600"
          >
            Home
          </Link>
        </li>

        {category && (
          <>
            <li aria-hidden="true" className="text-slate-400 select-none">
              /
            </li>
            <li>
              <button
                type="button"
                onClick={() => {
                  setOpen((prev) => !prev);
                  setQuery('');
                }}
                aria-expanded={open}
                aria-haspopup="menu"
                className={`inline-flex items-center gap-1 rounded-lg px-1.5 py-1 transition-colors ${
                  open
                    ? 'bg-indigo-50 text-indigo-700'
                    : 'text-slate-600 hover:bg-slate-200/70 hover:text-slate-900'
                }`}
              >
                <span>{category.title}</span>
                <ChevronDown
                  className={`h-3.5 w-3.5 transition-transform duration-150 ${
                    open ? 'rotate-180' : ''
                  }`}
                />
              </button>
            </li>
          </>
        )}

        <li aria-hidden="true" className="text-slate-400 select-none">
          /
        </li>
        <li aria-current="page" className="px-1 py-1 font-medium text-slate-900">
          {crumb.currentLabel}
        </li>
      </ol>

      {open && category && (
        <div
          role="menu"
          aria-label={`${category.title} menu`}
          className={`absolute top-full left-4 z-[35] mt-1.5 max-h-[65dvh] overflow-y-auto overscroll-contain rounded-2xl border border-slate-200 bg-white p-2 shadow-xl sm:left-6 lg:left-8 ${
            isLargeCategory
              ? 'w-[min(420px,calc(100vw-2rem))]'
              : 'w-[min(260px,calc(100vw-2rem))]'
          }`}
        >
          <div className="mb-1 flex items-center justify-between px-2.5 pt-1 pb-1.5">
            <span className="text-[11px] font-semibold tracking-wider text-slate-400 uppercase">
              {category.title}
            </span>
            <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-500">
              {category.links.length}
            </span>
          </div>

          {isLargeCategory && (
            <div className="relative mb-2 px-1">
              <Search className="pointer-events-none absolute top-1/2 left-3.5 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
              <input
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={`Search ${category.title}...`}
                className="w-full rounded-xl border border-slate-200 bg-slate-50 py-1.5 pr-7 pl-8 text-xs text-slate-900 outline-none focus:border-indigo-500"
              />
              {query && (
                <button
                  type="button"
                  onClick={() => setQuery('')}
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
                    setOpen(false);
                    setQuery('');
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
              No tools match &ldquo;{query}&rdquo;
            </p>
          )}
        </div>
      )}
    </nav>
  );
}
