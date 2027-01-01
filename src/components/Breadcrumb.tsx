import { Link, useLocation } from 'react-router-dom';
import { findRouteBreadcrumb } from '../data/navigation';

export function Breadcrumb() {
  const { pathname } = useLocation();
  const crumb = findRouteBreadcrumb(pathname);

  if (!crumb) return null;

  return (
    <nav
      aria-label="Breadcrumb"
      className="mx-auto w-full max-w-7xl px-4 pt-4 pb-0 sm:px-6 lg:px-8"
    >
      <ol className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs sm:text-sm">
        <li>
          <Link
            to="/"
            className="text-slate-500 transition-colors hover:text-indigo-600 dark:hover:text-indigo-400"
          >
            Home
          </Link>
        </li>

        {crumb.categoryTitle && (
          <>
            <li aria-hidden="true" className="text-slate-400 select-none">
              /
            </li>
            <li className="text-slate-500">{crumb.categoryTitle}</li>
          </>
        )}

        <li aria-hidden="true" className="text-slate-400 select-none">
          /
        </li>
        <li aria-current="page" className="font-medium text-slate-900">
          {crumb.currentLabel}
        </li>
      </ol>
    </nav>
  );
}
