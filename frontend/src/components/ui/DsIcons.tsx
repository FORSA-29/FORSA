// frontend/src/components/ui/DsIcons.tsx
// Jeu d'icônes du design system FORSA (source unique, remplace lucide-react).
// Style DS repris des assets Figma du projet : grille 24x24, trait 1.8 arrondi
// (caps/joins round), couleur héritée du contexte (currentColor) pour coller
// aux tokens DS (#0B2C25 par défaut, blanc sur fond sombre, #17664E en action).
import React from 'react';

export interface DsIconProps extends React.SVGProps<SVGSVGElement> {
  size?: number | string;
  strokeWidth?: number;
}

export type DsIconComponent = React.FC<DsIconProps>;
// Alias de compatibilité pour les composants qui typaient leurs icônes en Lucide.
export type LucideIcon = DsIconComponent;

function createDsIcon(children: React.ReactNode, extraClassName = ''): DsIconComponent {
  const C: DsIconComponent = ({ size = 24, className, strokeWidth = 1.8, style, ...props }) => (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={extraClassName ? `${extraClassName} ${className ?? ''}`.trim() : className}
      style={style}
      aria-hidden="true"
      {...props}
    >
      {children}
    </svg>
  );
  return C;
}

export const Bell = createDsIcon(
  <>
    <path d="M6 16.2V10.6C6 6.7 8.7 4 12 4C15.3 4 18 6.7 18 10.6V16.2L19.8 19.2H4.2L6 16.2Z" />
    <path d="M10.1 20.2C10.5 20.9 11.2 21.3 12 21.3C12.8 21.3 13.5 20.9 13.9 20.2" />
  </>
);
export const MapPin = createDsIcon(
  <>
    <path d="M12 21.2C12 21.2 5.6 15.7 5.6 10.6C5.6 7.1 8.5 4.3 12 4.3C15.5 4.3 18.4 7.1 18.4 10.6C18.4 15.7 12 21.2 12 21.2Z" />
    <path d="M12 12.8C13.21 12.8 14.2 11.81 14.2 10.6C14.2 9.39 13.21 8.4 12 8.4C10.79 8.4 9.8 9.39 9.8 10.6C9.8 11.81 10.79 12.8 12 12.8Z" />
  </>
);
export const Navigation = createDsIcon(<path d="M12 3.5L19 20L12 16.2L5 20L12 3.5Z" />);
export const Search = createDsIcon(
  <>
    <path d="M11 4.5C14.59 4.5 17.5 7.41 17.5 11C17.5 14.59 14.59 17.5 11 17.5C7.41 17.5 4.5 14.59 4.5 11C4.5 7.41 7.41 4.5 11 4.5Z" />
    <path d="M16.2 16.2L20.5 20.5" />
  </>
);
export const X = createDsIcon(<path d="M6 6L18 18M18 6L6 18" />);
export const Check = createDsIcon(<path d="M4.5 12.3L9.3 17.1L19.5 6.9" />);
export const ChevronDown = createDsIcon(<path d="M6 9.5L12 15.5L18 9.5" />);
export const ChevronRight = createDsIcon(<path d="M9 5L16 12L9 19" />);
export const Store = createDsIcon(
  <>
    <path d="M4.5 10.2L5.6 4.8C5.72 4.31 6.15 4 6.65 4H17.35C17.85 4 18.28 4.31 18.4 4.8L19.5 10.2" />
    <path d="M4.5 10.2C4.5 11.77 5.73 13 7.3 13C8.17 13 8.95 12.62 9.5 12.05C10.05 12.62 10.83 13 11.7 13C12.57 13 13.35 12.62 13.9 12.05C14.45 12.62 15.23 13 16.1 13C17.67 13 18.9 11.77 18.9 10.2" />
    <path d="M5.8 13.4V19.5C5.8 20.05 6.25 20.5 6.8 20.5H17.2C17.75 20.5 18.2 20.05 18.2 19.5V13.4" />
    <path d="M9.8 20.5V16.2H14.2V20.5" />
  </>
);
export const LayoutGrid = createDsIcon(
  <>
    <path d="M5.5 4H10.5C11.33 4 12 4.67 12 5.5V10.5C12 11.33 11.33 12 10.5 12H5.5C4.67 12 4 11.33 4 10.5V5.5C4 4.67 4.67 4 5.5 4Z" />
    <path d="M13.5 4H18.5C19.33 4 20 4.67 20 5.5V10.5C20 11.33 19.33 12 18.5 12H13.5C12.67 12 12 11.33 12 10.5V5.5C12 4.67 12.67 4 13.5 4Z" />
    <path d="M5.5 12H10.5C11.33 12 12 12.67 12 13.5V18.5C12 19.33 11.33 20 10.5 20H5.5C4.67 20 4 19.33 4 18.5V13.5C4 12.67 4.67 12 5.5 12Z" />
    <path d="M13.5 12H18.5C19.33 12 20 12.67 20 13.5V18.5C20 19.33 19.33 20 18.5 20H13.5C12.67 20 12 19.33 12 18.5V13.5C12 12.67 12.67 12 13.5 12Z" />
  </>
);
export const LayoutDashboard = LayoutGrid;
export const Camera = createDsIcon(
  <>
    <path d="M4 8H5.4L7 5.2C7.3 4.68 7.86 4.35 8.46 4.35H15.54C16.14 4.35 16.7 4.68 17 5.2L18.6 8H20C20.55 8 21 8.45 21 9V18.5C21 19.6 20.1 20.5 19 20.5H5C3.9 20.5 3 19.6 3 18.5V9C3 8.45 3.45 8 4 8Z" />
    <path d="M12 16.3C13.93 16.3 15.5 14.73 15.5 12.8C15.5 10.87 13.93 9.3 12 9.3C10.07 9.3 8.5 10.87 8.5 12.8C8.5 14.73 10.07 16.3 12 16.3Z" />
  </>
);
export const ZoomIn = createDsIcon(
  <>
    <path d="M11 4.5C14.59 4.5 17.5 7.41 17.5 11C17.5 14.59 14.59 17.5 11 17.5C7.41 17.5 4.5 14.59 4.5 11C4.5 7.41 7.41 4.5 11 4.5Z" />
    <path d="M16.2 16.2L20.5 20.5" />
    <path d="M11 8.5V13.5" />
    <path d="M8.5 11H13.5" />
  </>
);
export const ZoomOut = createDsIcon(
  <>
    <path d="M11 4.5C14.59 4.5 17.5 7.41 17.5 11C17.5 14.59 14.59 17.5 11 17.5C7.41 17.5 4.5 14.59 4.5 11C4.5 7.41 7.41 4.5 11 4.5Z" />
    <path d="M16.2 16.2L20.5 20.5" />
    <path d="M8.5 11H13.5" />
  </>
);
export const Mail = createDsIcon(
  <>
    <path d="M4 6.5H20C20.55 6.5 21 6.95 21 7.5V16.5C21 17.6 20.1 18.5 19 18.5H5C3.9 18.5 3 17.6 3 16.5V7.5C3 6.95 3.45 6.5 4 6.5Z" />
    <path d="M3.5 7.2L12 13.2L20.5 7.2" />
  </>
);
export const CheckCircle2 = createDsIcon(
  <>
    <path d="M12 3.6C16.7 3.6 20.4 7.3 20.4 12C20.4 16.7 16.7 20.4 12 20.4C7.3 20.4 3.6 16.7 3.6 12C3.6 7.3 7.3 3.6 12 3.6Z" />
    <path d="M8.2 12.3L11 15.1L15.9 9.6" />
  </>
);
export const Send = createDsIcon(
  <>
    <path d="M4 12L20 4L15.5 20L11.8 13.8L4 12Z" />
    <path d="M11.8 13.8L20 4" />
  </>
);
export const Loader2 = createDsIcon(
  <path d="M20.5 12C20.5 16.7 16.7 20.5 12 20.5C7.3 20.5 3.5 16.7 3.5 12C3.5 7.3 7.3 3.5 12 3.5C15.4 3.5 18.3 5.4 19.7 8.2" />,
  'animate-spin'
);
export const Phone = createDsIcon(
  <path d="M5.2 4H8.3L9.6 8.4L7.4 10.1C8.4 12.3 9.7 13.6 11.9 14.6L13.6 12.4L18 13.7V16.8C18 17.9 17.1 18.8 16 18.7C10.7 18.4 5.6 13.3 5.3 8C5.2 6.9 6.1 6 5.2 4Z" />
);
export const ExternalLink = createDsIcon(
  <>
    <path d="M14 4H20V10" />
    <path d="M20 4L11 13" />
    <path d="M9 5H6.5C5.12 5 4 6.12 4 7.5V17.5C4 18.88 5.12 20 6.5 20H16.5C17.88 20 19 18.88 19 17.5V15" />
  </>
);
export const ShieldCheck = createDsIcon(
  <>
    <path d="M12 3.5L6.3 5.6C5.55 5.88 5 6.6 5 7.4V12C5 16.4 8 19.4 12 20.7C16 19.4 19 16.4 19 12V7.4C19 6.6 18.45 5.88 17.7 5.6L12 3.5Z" />
    <path d="M9.2 11.8L11.3 13.9L15 9.9" />
  </>
);
export const User = createDsIcon(
  <>
    <path d="M12 11.4C13.93 11.4 15.5 9.83 15.5 7.9C15.5 5.97 13.93 4.4 12 4.4C10.07 4.4 8.5 5.97 8.5 7.9C8.5 9.83 10.07 11.4 12 11.4Z" />
    <path d="M4.5 19.8C5.4 16.6 8.4 14.6 12 14.6C15.6 14.6 18.6 16.6 19.5 19.8" />
  </>
);
export const Eye = createDsIcon(
  <>
    <path d="M2.8 10.2C4.6 6.4 8 4.2 12 4.2C16 4.2 19.4 6.4 21.2 10.2C19.4 14 16 16.2 12 16.2C8 16.2 4.6 14 2.8 10.2Z" />
    <path d="M12 14.6C14.22 14.6 16 12.82 16 10.6C16 8.38 14.22 6.6 12 6.6C9.78 6.6 8 8.38 8 10.6C8 12.82 9.78 14.6 12 14.6Z" />
  </>
);
export const EyeOff = createDsIcon(
  <>
    <path d="M4.5 4.5L19.5 19.5" />
    <path d="M10.7 5.9C11.1 5.8 11.5 5.75 12 5.75C15.9 5.75 19.3 8 21 10.6C20.5 11.37 19.85 12.1 19.1 12.75" />
    <path d="M6.1 6.6C4.2 7.6 3.1 9.3 3 10.6C4.7 13.2 8.1 15.45 12 15.45C13.15 15.45 14.25 15.26 15.25 14.9" />
    <path d="M9.9 10.6C9.9 12.15 11.15 13.4 12.7 13.4C13.35 13.4 13.95 13.18 14.42 12.8" />
  </>
);
const ClockBase = createDsIcon(
  <>
    <path d="M12 3.6C16.7 3.6 20.4 7.3 20.4 12C20.4 16.7 16.7 20.4 12 20.4C7.3 20.4 3.6 16.7 3.6 12C3.6 7.3 7.3 3.6 12 3.6Z" />
    <path d="M12 7.2V12L15.2 13.8" />
  </>
);
export const Clock = ClockBase;
export const Clock3 = ClockBase;
export const RefreshCw = createDsIcon(
  <>
    <path d="M20.2 12C20.2 16.4 16.6 20 12.2 20C7.8 20 4.2 16.4 4.2 12C4.2 7.6 7.8 4 12.2 4C14.9 4 17.3 5.3 18.8 7.4" />
    <path d="M19.2 3.8V8.2H14.8" />
  </>
);
export const RotateCcw = createDsIcon(
  <>
    <path d="M3.5 12C3.5 7.3 7.3 3.5 12 3.5C16.7 3.5 20.5 7.3 20.5 12C20.5 16.7 16.7 20.5 12 20.5C8.9 20.5 6.2 18.9 4.7 16.4" />
    <path d="M3.5 3.8V8.3H8" />
  </>
);
export const ArrowRight = createDsIcon(
  <>
    <path d="M4 12H19.5" />
    <path d="M13.8 6.3L19.5 12L13.8 17.7" />
  </>
);
export const ArrowLeft = createDsIcon(
  <>
    <path d="M20 12H4.5" />
    <path d="M10.2 6.3L4.5 12L10.2 17.7" />
  </>
);
export const Laptop = createDsIcon(
  <>
    <path d="M5.5 5H18.5C19.33 5 20 5.67 20 6.5V16H4V6.5C4 5.67 4.67 5 5.5 5Z" />
    <path d="M2.5 19.5H21.5" />
  </>
);
export const Smartphone = createDsIcon(
  <>
    <path d="M7 3.5H17C17.83 3.5 18.5 4.17 18.5 5V19C18.5 19.83 17.83 20.5 17 20.5H7C6.17 20.5 5.5 19.83 5.5 19V5C5.5 4.17 6.17 3.5 7 3.5Z" />
    <path d="M11 17.8H13" />
  </>
);
export const Globe = createDsIcon(
  <>
    <path d="M12 3.5C16.69 3.5 20.5 7.31 20.5 12C20.5 16.69 16.69 20.5 12 20.5C7.31 20.5 3.5 16.69 3.5 12C3.5 7.31 7.31 3.5 12 3.5Z" />
    <path d="M3.6 9.2H20.4" />
    <path d="M3.6 14.8H20.4" />
    <path d="M12 3.5C14.7 5.9 15.9 8.8 15.9 12C15.9 15.2 14.7 18.1 12 20.5C9.3 18.1 8.1 15.2 8.1 12C8.1 8.8 9.3 5.9 12 3.5Z" />
  </>
);
export const Trash2 = createDsIcon(
  <>
    <path d="M4 6.5H20" />
    <path d="M9 6V4.8C9 4.35 9.35 4 9.8 4H14.2C14.65 4 15 4.35 15 4.8V6" />
    <path d="M6 6.5L6.8 19.3C6.85 19.95 7.4 20.5 8.05 20.5H15.95C16.6 20.5 17.15 19.95 17.2 19.3L18 6.5" />
    <path d="M10 10.5V16.5" />
    <path d="M14 10.5V16.5" />
  </>
);
export const Lock = createDsIcon(
  <>
    <path d="M6 10.5V8C6 5.24 8.24 3 11 3H13C15.76 3 18 5.24 18 8V10.5" />
    <path d="M5 10.5H19C19.55 10.5 20 10.95 20 11.5V19C20 19.55 19.55 20 19 20H5C4.45 20 4 19.55 4 19V11.5C4 10.95 4.45 10.5 5 10.5Z" />
    <path d="M12 16.2V13.8" />
  </>
);
export const KeyRound = createDsIcon(
  <>
    <path d="M14.5 3.8C11.3 3.8 8.7 6.4 8.7 9.6C8.7 10.2 8.8 10.8 9 11.4L3.8 16.6V20.2H7.4V16.9L10.9 13.4C11.8 13.9 12.9 14.2 14 14.2C17.2 14.2 19.8 11.6 19.8 8.4C19.8 5.9 17.9 3.8 14.5 3.8Z" />
    <path d="M15.8 8.4H15.81" />
  </>
);
export const FileText = createDsIcon(
  <>
    <path d="M6.5 3.5H14L19 8.5V19C19 19.83 18.33 20.5 17.5 20.5H6.5C5.67 20.5 5 19.83 5 19V5C5 4.17 5.67 3.5 6.5 3.5Z" />
    <path d="M14 3.5V8.5H19" />
    <path d="M8.5 13H15.5" />
    <path d="M8.5 16.5H13" />
  </>
);
export const Home = createDsIcon(
  <>
    <path d="M4 11.2L12 4L20 11.2" />
    <path d="M6.3 9.4V20H17.7V9.4" />
    <path d="M10 20V14.8H14V20" />
  </>
);
export const Menu = createDsIcon(
  <>
    <path d="M4 7H20" />
    <path d="M4 12H20" />
    <path d="M4 17H20" />
  </>
);
export const Heart = createDsIcon(
  <path d="M12 20.4C12 20.4 3.8 15.4 3.8 9.7C3.8 7.1 5.7 5.1 8.1 5.1C9.7 5.1 11.1 5.9 12 7.1C12.9 5.9 14.3 5.1 15.9 5.1C18.3 5.1 20.2 7.1 20.2 9.7C20.2 15.4 12 20.4 12 20.4Z" />
);
export const Leaf = createDsIcon(
  <>
    <path d="M5 19C5 10.5 10.5 5 19.5 4.5C19.5 13.5 14 19 5.5 19H5Z" />
    <path d="M5 19C6.5 14.5 9.5 11 14.5 8.5" />
  </>
);
export const SlidersHorizontal = createDsIcon(
  <>
    <path d="M4 7H13.2" />
    <path d="M17.8 7H20" />
    <path d="M15.5 4.8C16.71 4.8 17.7 5.79 17.7 7C17.7 8.21 16.71 9.2 15.5 9.2C14.29 9.2 13.3 8.21 13.3 7C13.3 5.79 14.29 4.8 15.5 4.8Z" />
    <path d="M4 12H7.2" />
    <path d="M11.8 12H20" />
    <path d="M9.5 9.8C10.71 9.8 11.7 10.79 11.7 12C11.7 13.21 10.71 14.2 9.5 14.2C8.29 14.2 7.3 13.21 7.3 12C7.3 10.79 8.29 9.8 9.5 9.8Z" />
    <path d="M4 17H16.2" />
    <path d="M20 17H20.8" />
    <path d="M18.5 14.8C19.71 14.8 20.7 15.79 20.7 17C20.7 18.21 19.71 19.2 18.5 19.2C17.29 19.2 16.3 18.21 16.3 17C16.3 15.79 17.29 14.8 18.5 14.8Z" />
  </>
);
export const Package = createDsIcon(
  <>
    <path d="M12 3L20 7.4V16.1L12 20.5L4 16.1V7.4L12 3Z" />
    <path d="M4.3 7.6L12 11.8L19.7 7.6" />
    <path d="M12 11.8V20.2" />
  </>
);
const CartBase = createDsIcon(
  <>
    <path d="M3 4H4.8L6.9 15.2C7.05 16.05 7.8 16.65 8.66 16.65H17.2C18.04 16.65 18.77 16.07 18.95 15.25L20.3 8.4C20.42 7.8 19.97 7.25 19.36 7.25H6.1" />
    <path d="M9.3 20.6H9.31" />
    <path d="M17.8 20.6H17.81" />
  </>
);
export const ShoppingCart = CartBase;
export const ShoppingBag = createDsIcon(
  <>
    <path d="M6 8H18L19.2 19.2C19.26 19.85 18.75 20.4 18.1 20.4H5.9C5.25 20.4 4.74 19.85 4.8 19.2L6 8Z" />
    <path d="M9 11V7.5C9 5.57 10.34 4 12 4C13.66 4 15 5.57 15 7.5V11" />
  </>
);
export const ShoppingBasket = createDsIcon(
  <>
    <path d="M5.5 9L7.5 19.4C7.58 19.87 8 20.2 8.48 20.2H15.52C16 20.2 16.42 19.87 16.5 19.4L18.5 9" />
    <path d="M3.5 9H20.5" />
    <path d="M8.5 9L12 3.8L15.5 9" />
    <path d="M9.5 13.2V16.5" />
    <path d="M14.5 13.2V16.5" />
  </>
);
const STAR_PATH = 'M12 3.6L14.6 8.9L20.5 9.8L16.2 14L17.2 19.8L12 17.1L6.8 19.8L7.8 14L3.5 9.8L9.4 8.9L12 3.6Z';
export const Star: DsIconComponent = ({ size = 24, className, strokeWidth = 1.8, fill, style, ...props }) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill={fill ?? 'none'}
    stroke="currentColor"
    strokeWidth={strokeWidth}
    strokeLinecap="round"
    strokeLinejoin="round"
    className={className}
    style={style}
    aria-hidden="true"
    {...props}
  >
    <path d={STAR_PATH} />
  </svg>
);
export const Tag = createDsIcon(
  <>
    <path d="M4 4H11L20 13L13 20L4 11V4Z" />
    <path d="M8 8.2H8.01" />
  </>
);
export const Percent = createDsIcon(
  <>
    <path d="M18.5 5.5L8.8 18.5" />
    <path d="M8 5.2C9.1 5.2 10 6.1 10 7.2C10 8.3 9.1 9.2 8 9.2C6.9 9.2 6 8.3 6 7.2C6 6.1 6.9 5.2 8 5.2Z" />
    <path d="M16 14.8C17.1 14.8 18 15.7 18 16.8C18 17.9 17.1 18.8 16 18.8C14.9 18.8 14 17.9 14 16.8C14 15.7 14.9 14.8 16 14.8Z" />
  </>
);
export const ListChecks = createDsIcon(
  <>
    <path d="M10 6H20.5" />
    <path d="M10 12H20.5" />
    <path d="M10 18H20.5" />
    <path d="M3.2 6.3L4.5 7.6L7 4.9" />
    <path d="M3.2 12.3L4.5 13.6L7 10.9" />
    <path d="M3.2 18.3L4.5 19.6L7 16.9" />
  </>
);
export const Map = createDsIcon(
  <>
    <path d="M9 4L3.5 6V20L9 18L15 20L20.5 18V4L15 6L9 4Z" />
    <path d="M9 4V18" />
    <path d="M15 6V20" />
  </>
);
export const Plus = createDsIcon(
  <>
    <path d="M12 5V19" />
    <path d="M5 12H19" />
  </>
);
export const Minus = createDsIcon(<path d="M5 12H19" />);
export const Wallet = createDsIcon(
  <>
    <path d="M5 6.5H18.5C19.6 6.5 20.5 7.4 20.5 8.5V17C20.5 18.1 19.6 19 18.5 19H5C3.9 19 3 18.1 3 17V8.5C3 7.4 3.9 6.5 5 6.5Z" />
    <path d="M3 9.8H20.5" />
    <path d="M16.8 14.6H16.81" />
  </>
);
export const LocateFixed = createDsIcon(
  <>
    <path d="M12 10.2C13.1 10.2 14 11.1 14 12.2C14 13.3 13.1 14.2 12 14.2C10.9 14.2 10 13.3 10 12.2C10 11.1 10.9 10.2 12 10.2Z" />
    <path d="M12 3.8V6.2" />
    <path d="M12 18.2V20.6" />
    <path d="M3.8 12H6.2" />
    <path d="M17.8 12H20.2" />
    <path d="M12 5.2C16 5.2 19.2 8.4 19.2 12.4" />
  </>
);
export const QrCode = createDsIcon(
  <>
    <path d="M4 4H10V10H4V4Z" />
    <path d="M7 7H7.01" />
    <path d="M14 4H20V10H14V4Z" />
    <path d="M17 7H17.01" />
    <path d="M4 14H10V20H4V14Z" />
    <path d="M7 17H7.01" />
    <path d="M14 14H17V17H14V14Z" />
    <path d="M20 14V14.01" />
    <path d="M14 20H14.01" />
    <path d="M18 18H20V20H18V18Z" />
  </>
);
export const ScanLine = createDsIcon(
  <>
    <path d="M4 8V5.5C4 4.67 4.67 4 5.5 4H8" />
    <path d="M16 4H18.5C19.33 4 20 4.67 20 5.5V8" />
    <path d="M20 16V18.5C20 19.33 19.33 20 18.5 20H16" />
    <path d="M8 20H5.5C4.67 20 4 19.33 4 18.5V16" />
    <path d="M4 12H20" />
  </>
);
export const ScanSearch = createDsIcon(
  <>
    <path d="M4 8V5.5C4 4.67 4.67 4 5.5 4H8" />
    <path d="M16 4H18.5C19.33 4 20 4.67 20 5.5V8" />
    <path d="M20 16V18.5C20 19.33 19.33 20 18.5 20H16" />
    <path d="M8 20H5.5C4.67 20 4 19.33 4 18.5V16" />
    <path d="M11 8.2C12.88 8.2 14.4 9.72 14.4 11.6C14.4 13.48 12.88 15 11 15C9.12 15 7.6 13.48 7.6 11.6C7.6 9.72 9.12 8.2 11 8.2Z" />
    <path d="M13.3 13.9L16 16.6" />
  </>
);
export const AlertCircle = createDsIcon(
  <>
    <path d="M12 3.6C16.7 3.6 20.4 7.3 20.4 12C20.4 16.7 16.7 20.4 12 20.4C7.3 20.4 3.6 16.7 3.6 12C3.6 7.3 7.3 3.6 12 3.6Z" />
    <path d="M12 7.5V13" />
    <path d="M12 16.2H12.01" />
  </>
);
const AlertTriangleBase = createDsIcon(
  <>
    <path d="M12 4.2L20.8 19.5H3.2L12 4.2Z" />
    <path d="M12 10V14.2" />
    <path d="M12 17H12.01" />
  </>
);
export const AlertTriangle = AlertTriangleBase;
export const TriangleAlert = AlertTriangleBase;
export const Sparkles = createDsIcon(
  <>
    <path d="M12 4L13.9 9.2L19 11L13.9 12.9L12 18L10.1 12.9L5 11L10.1 9.2L12 4Z" />
    <path d="M18.5 15.5L19.2 17.3L21 18L19.2 18.7L18.5 20.5L17.8 18.7L16 18L17.8 17.3L18.5 15.5Z" />
  </>
);
export const Save = createDsIcon(
  <>
    <path d="M5.5 3.5H16L20.5 8V19C20.5 19.83 19.83 20.5 19 20.5H5.5C4.67 20.5 4 19.83 4 19V5C4 4.17 4.67 3.5 5.5 3.5Z" />
    <path d="M8 3.5V8.5H16V3.5" />
    <path d="M8 20.5V13.5H16V20.5" />
  </>
);
const CalendarBase = createDsIcon(
  <>
    <path d="M4.5 6H19.5C20.05 6 20.5 6.45 20.5 7V19C20.5 19.55 20.05 20 19.5 20H4.5C3.95 20 3.5 19.55 3.5 19V7C3.5 6.45 3.95 6 4.5 6Z" />
    <path d="M3.5 10H20.5" />
    <path d="M8 3.5V7" />
    <path d="M16 3.5V7" />
  </>
);
export const CalendarDays = CalendarBase;
const CalendarCheckBase = createDsIcon(
  <>
    <path d="M4.5 6H19.5C20.05 6 20.5 6.45 20.5 7V19C20.5 19.55 20.05 20 19.5 20H4.5C3.95 20 3.5 19.55 3.5 19V7C3.5 6.45 3.95 6 4.5 6Z" />
    <path d="M3.5 10H20.5" />
    <path d="M8 3.5V7" />
    <path d="M16 3.5V7" />
    <path d="M8.8 14.6L11.1 16.9L15.4 12.4" />
  </>
);
export const CalendarCheck = CalendarCheckBase;
export const CalendarCheck2 = CalendarCheckBase;
export const ImagePlus = createDsIcon(
  <>
    <path d="M4.5 5H19.5C20.05 5 20.5 5.45 20.5 6V18C20.5 18.55 20.05 19 19.5 19H4.5C3.95 19 3.5 18.55 3.5 18V6C3.5 5.45 3.95 5 4.5 5Z" />
    <path d="M12 9.5V15" />
    <path d="M9.25 12.25H14.75" />
    <path d="M4 16L8.5 11.5L11 14L13.5 11.5L20 18" />
  </>
);
export const UploadCloud = createDsIcon(
  <>
    <path d="M7.5 18.5H17.5C19.7 18.5 21.5 16.7 21.5 14.5C21.5 12.6 20.2 11.1 18.5 10.6C17.9 8.3 15.8 6.6 13.3 6.6C10.4 6.6 8.1 8.8 7.9 11.6C6.2 12.1 5 13.6 5 15.4C5 17.1 6.1 18.5 7.5 18.5Z" />
    <path d="M12 12.5V19" />
    <path d="M9.8 14.7L12 12.5L14.2 14.7" />
  </>
);
export const FileImage = FileText;
const PencilBase = createDsIcon(
  <>
    <path d="M4.5 19.5L5.6 15.4L15.2 5.8C16 5 17.3 5 18.1 5.8L18.2 5.9C19 6.7 19 8 18.2 8.8L8.6 18.4L4.5 19.5Z" />
    <path d="M13.8 7.2L16.8 10.2" />
  </>
);
export const Pencil = PencilBase;
export const Edit = PencilBase;
export const Edit2 = PencilBase;
export const Banknote = createDsIcon(
  <>
    <path d="M3.5 7H20.5C20.78 7 21 7.22 21 7.5V16.5C21 16.78 20.78 17 20.5 17H3.5C3.22 17 3 16.78 3 16.5V7.5C3 7.22 3.22 7 3.5 7Z" />
    <path d="M12 14.8C13.66 14.8 15 13.66 15 12.25C15 10.84 13.66 9.85 12 9.85C10.34 9.85 9 10.84 9 12.25C9 13.66 10.34 14.8 12 14.8Z" />
    <path d="M6.5 9.5H6.51" />
    <path d="M17.5 14.5H17.51" />
  </>
);
export const History = createDsIcon(
  <>
    <path d="M4.5 12C4.5 7.4 8.1 3.8 12.2 3.8C16.3 3.8 19.5 7 19.5 11.1C19.5 15.2 16.3 18.4 12.2 18.4C10 18.4 8 17.5 6.6 16" />
    <path d="M4 4.5V8.8H8.3" />
    <path d="M12.2 7.8V12L15 13.6" />
  </>
);
export const Inbox = createDsIcon(
  <>
    <path d="M4 13.5L6.2 5.8C6.4 5.1 7.05 4.6 7.8 4.6H16.2C16.95 4.6 17.6 5.1 17.8 5.8L20 13.5V18.8C20 19.4 19.55 19.9 19 19.9H5C4.45 19.9 4 19.4 4 18.8V13.5Z" />
    <path d="M4 13.5H9L10.4 15.8C10.7 16.3 11.3 16.6 12 16.6C12.7 16.6 13.3 16.3 13.6 15.8L15 13.5H20" />
  </>
);
// Icônes catégories (même style DS) utilisées par CategoryIcon pour traduire
// les clés texte renvoyées par MS2 (« croissant », « apple », …).
export const Apple = createDsIcon(
  <>
    <path d="M12 8C10.8 6.6 9.2 5.9 7.6 6.2C5.1 6.7 3.8 9.3 4.4 12.6C4.9 15.8 7.2 19.4 9.8 19.3C10.7 19.26 11.3 18.9 12 18.9C12.7 18.9 13.3 19.26 14.2 19.3C16.8 19.4 19.1 15.8 19.6 12.6C20.2 9.3 18.9 6.7 16.4 6.2C14.8 5.9 13.2 6.6 12 8Z" />
    <path d="M12 8C12 5.9 13.1 4.3 15 3.8C15.2 5.9 14 7.5 12 8Z" />
  </>
);
export const Croissant = createDsIcon(
  <>
    <path d="M4.2 13.5C4.6 9.8 7.5 6.9 11.2 6.5L12 6.4L12.8 6.5C16.5 6.9 19.4 9.8 19.8 13.5L19.9 14.8C19.93 15.3 19.5 15.7 19 15.7H5C4.5 15.7 4.07 15.3 4.1 14.8L4.2 13.5Z" />
    <path d="M8.2 7.6C8.6 9.6 8.6 12 8.2 14.5" />
    <path d="M15.8 7.6C15.4 9.6 15.4 12 15.8 14.5" />
    <path d="M12 6.4V15.7" />
  </>
);
export const CakeSlice = createDsIcon(
  <>
    <path d="M4 10.5L19 5.5V17.5C19 18.05 18.55 18.5 18 18.5H5C4.45 18.5 4 18.05 4 17.5V10.5Z" />
    <path d="M4 13.8H19" />
    <path d="M8 9.3C8 7.9 9.1 6.8 10.5 6.8C11.9 6.8 13 7.9 13 9.3" />
  </>
);
export const Carrot = createDsIcon(
  <>
    <path d="M14.5 9.5C16.6 7.4 16.9 4.9 16.9 4.9C16.9 4.9 14.4 5.2 12.3 7.3C10.7 8.9 10 10.9 9.5 13.6L7 11.1C6.6 10.7 5.9 10.7 5.5 11.1L4.6 12C4.2 12.4 4.2 13.1 4.6 13.5L10.5 19.4C10.9 19.8 11.6 19.8 12 19.4L12.9 18.5C13.3 18.1 13.3 17.4 12.9 17L10.4 14.5C13.1 14 15.1 13.3 16.7 11.7" />
    <path d="M12.5 9.5L14 11" />
    <path d="M13.8 8.2L15.3 9.7" />
  </>
);
export const Coffee = createDsIcon(
  <>
    <path d="M5 9.5H16.5V15.5C16.5 17.7 14.7 19.5 12.5 19.5H9C6.8 19.5 5 17.7 5 15.5V9.5Z" />
    <path d="M16.5 10.8H18.1C19.3 10.8 20.3 11.8 20.3 13C20.3 14.2 19.3 15.2 18.1 15.2H16.5" />
    <path d="M8.5 5.8C8.5 4.9 9.2 4.5 9.2 3.6" />
    <path d="M12.2 5.8C12.2 4.9 12.9 4.5 12.9 3.6" />
  </>
);
export const Beef = createDsIcon(
  <>
    <path d="M12 4.2C16.6 4.2 20.3 7.9 20.3 12.5C20.3 17.1 16.6 20.8 12 20.8C7.4 20.8 3.7 17.1 3.7 12.5C3.7 7.9 7.4 4.2 12 4.2Z" />
    <path d="M12 9.2C13.66 9.2 15 10.54 15 12.2C15 13.86 13.66 15.2 12 15.2C10.34 15.2 9 13.86 9 12.2C9 10.54 10.34 9.2 12 9.2Z" />
  </>
);
export const Fish = createDsIcon(
  <>
    <path d="M6.5 12C8.8 8.3 12 6.2 15.2 6.2C17.5 6.2 19.3 7.5 20.3 9.5L16.5 12L20.3 14.5C19.3 16.5 17.5 17.8 15.2 17.8C12 17.8 8.8 15.7 6.5 12Z" />
    <path d="M6.5 12L4 9.5V14.5L6.5 12Z" />
    <path d="M16.5 10.2H16.51" />
  </>
);
export const Milk = createDsIcon(
  <>
    <path d="M8.5 3.5H15.5V6L17 8C17.3 8.4 17.5 8.9 17.5 9.4V19C17.5 19.83 16.83 20.5 16 20.5H8C7.17 20.5 6.5 19.83 6.5 19V9.4C6.5 8.9 6.7 8.4 7 8L8.5 6V3.5Z" />
    <path d="M6.5 12.5H17.5" />
  </>
);
export const Pizza = createDsIcon(
  <>
    <path d="M4 5.5C8 4.6 16 4.6 20 5.5L12.6 19.1C12.3 19.65 11.7 19.65 11.4 19.1L4 5.5Z" />
    <path d="M4 5.5C7 8 9.5 11.5 11 15.5" />
    <path d="M15 9.5H15.01" />
    <path d="M10.5 13.5H10.51" />
  </>
);
export const UtensilsCrossed = createDsIcon(
  <>
    <path d="M8 3.5V10.5" />
    <path d="M5 3.5V8C5 9.4 6.1 10.5 7.5 10.5C8.9 10.5 10 9.4 10 8V3.5" />
    <path d="M7.5 10.5V20.5" />
    <path d="M16.5 3.5C15 5.5 14.2 8.3 14.2 11.2C14.2 12.6 14.8 13.5 16 13.5V20.5" />
    <path d="M19.5 3.5C18.6 5.4 18.2 7.4 18.2 9.4C18.2 11.2 18.8 12.3 19.6 12.9" />
  </>
);




