export interface NavLinkItem {
  to: string;
  label: string;
}

export interface ToolCategory {
  id: string;
  title: string;
  links: NavLinkItem[];
}

export const toolCategories: ToolCategory[] = [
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
      { to: '/split-pdf', label: 'Split PDF' },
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
  {
    id: 'utilities',
    title: 'Utilities',
    links: [
      { to: '/qr-generator', label: 'QR Code Generator' },
    ],
  },
];

export const allToolLinks: NavLinkItem[] = toolCategories.flatMap((c) => c.links);

export const infoLinks: NavLinkItem[] = [
  { to: '/about', label: 'About' },
  { to: '/contact', label: 'Contact' },
];

const standalonePageLabels: Record<string, string> = {
  '/about': 'About',
  '/contact': 'Contact',
  '/privacy': 'Privacy Policy',
  '/terms': 'Terms of Service',
};

export interface BreadcrumbData {
  category?: ToolCategory;
  currentLabel: string;
}

export function findRouteBreadcrumb(pathname: string): BreadcrumbData | null {
  if (pathname === '/') return null;

  for (const cat of toolCategories) {
    const match = cat.links.find((link) => link.to === pathname);
    if (match) {
      return {
        category: cat,
        currentLabel: match.label,
      };
    }
  }

  const standalone = standalonePageLabels[pathname];
  if (standalone) {
    return { currentLabel: standalone };
  }

  return null;
}
