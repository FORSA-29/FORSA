import type React from 'react';

export interface SidebarNavItem {
  id: string;
  label: string;
  icon?: React.ElementType;
  svgIcon?: string;
  to?: string;
  badge?: number;
  /** Règle optionnelle pour marquer l'entrée active selon l'URL courante. */
  isActive?: (pathname: string) => boolean;
}
