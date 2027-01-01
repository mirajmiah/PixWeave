import { ReactNode } from 'react';
import { Navbar } from './Navbar';
import { Breadcrumb } from './Breadcrumb';
import { Footer } from './Footer';

interface LayoutProps {
  children: ReactNode;
}

export function Layout({ children }: LayoutProps) {
  return (
    <div className="flex min-h-screen flex-col bg-slate-50 pt-[calc(4rem+env(safe-area-inset-top))] text-slate-900">
      <Navbar />
      <Breadcrumb />
      <main className="flex-1">{children}</main>
      <Footer />
    </div>
  );
}
