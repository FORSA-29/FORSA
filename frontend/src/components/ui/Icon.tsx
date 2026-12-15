import React from 'react';
import { cn } from './cn';

// Import des icônes SVG officielles extraites de Figma
import iconBuilding from '../../assets/icons/figma/boutique-building.svg';
import iconPin from '../../assets/icons/figma/boutique-pin.svg';
import iconPinEmpty from '../../assets/icons/figma/boutique-pin-empty.svg';
import iconPinLarge from '../../assets/icons/figma/boutique-pin-large.svg';
import iconClock from '../../assets/icons/figma/boutique-clock.svg';
import iconPhone from '../../assets/icons/input-phone.svg';
import iconFile from '../../assets/icons/input-file-text.svg';
import iconDown from '../../assets/icons/input-chevron-down.svg';
import iconBack from '../../assets/icons/arrow-left.svg';
import iconCheck from '../../assets/icons/figma/boutique-check.svg';
import iconCheckSuccess from '../../assets/icons/figma/boutique-check-success.svg';
import iconAlert from '../../assets/icons/figma/boutique-alert-warn.svg';
import iconAlertc from '../../assets/icons/figma/boutique-alertc.svg';
import iconRefresh from '../../assets/icons/figma/boutique-refresh.svg';
import iconWifioff from '../../assets/icons/figma/boutique-wifioff.svg';
import iconBell from '../../assets/icons/figma/boutique-bell.svg';
import iconInfo from '../../assets/icons/information-circle.svg';
import iconUser from '../../assets/icons/input-user.svg';
// Jeu DS FORSA (assets/icons/ds) — même style que les icônes Figma ci-dessus
// (trait #0B2C25, 1.8, caps ronds). Source unique pour tout le site.
import iconSearch from '../../assets/icons/ds/search.svg';
import iconCart from '../../assets/icons/ds/cart.svg';
import iconCartWhite from '../../assets/icons/ds/cart-white.svg';
import iconQr from '../../assets/icons/ds/qr.svg';
import iconPackage from '../../assets/icons/ds/package.svg';
import iconSliders from '../../assets/icons/ds/sliders.svg';
import iconHeart from '../../assets/icons/ds/heart.svg';
import iconGlobe from '../../assets/icons/ds/globe.svg';
import iconMenu from '../../assets/icons/ds/menu.svg';
import iconStar from '../../assets/icons/ds/star.svg';
import iconStarFill from '../../assets/icons/ds/star-fill.svg';
import iconBellWhite from '../../assets/icons/ds/bell-white.svg';
import iconPinWhite from '../../assets/icons/ds/pin-white.svg';
import iconHome from '../../assets/icons/ds/home.svg';
import iconNavigation from '../../assets/icons/ds/navigation.svg';
import iconMapDs from '../../assets/icons/ds/map.svg';
import iconGrid from '../../assets/icons/ds/grid.svg';
import iconListChecks from '../../assets/icons/ds/list-checks.svg';
import iconWallet from '../../assets/icons/ds/wallet.svg';
import iconTag from '../../assets/icons/ds/tag.svg';
import iconMinus from '../../assets/icons/ds/minus.svg';
import iconPlus from '../../assets/icons/ds/plus.svg';
import iconSend from '../../assets/icons/ds/send.svg';
import iconExternal from '../../assets/icons/ds/external.svg';
import iconLaptop from '../../assets/icons/ds/laptop.svg';
import iconEyeOff from '../../assets/icons/ds/eye-off.svg';
import iconZoomIn from '../../assets/icons/ds/zoom-in.svg';
import iconZoomOut from '../../assets/icons/ds/zoom-out.svg';
import iconRotate from '../../assets/icons/ds/rotate.svg';
import iconAlertTriangle from '../../assets/icons/ds/alert-triangle.svg';
import iconSave from '../../assets/icons/ds/save.svg';
import iconChevronRight from '../../assets/icons/ds/chevron-right.svg';

export const iconMap = {
  building: iconBuilding,
  pin: iconPin,
  'pin-empty': iconPinEmpty,
  'pin-large': iconPinLarge,
  clock: iconClock,
  phone: iconPhone,
  file: iconFile,
  down: iconDown,
  'chevron-down': iconDown,
  back: iconBack,
  'arrow-left': iconBack,
  check: iconCheck,
  'check-success': iconCheckSuccess,
  alert: iconAlert,
  'alert-warn': iconAlert,
  alertc: iconAlertc,
  'alert-circle': iconAlertc,
  refresh: iconRefresh,
  wifioff: iconWifioff,
  'wifi-off': iconWifioff,
  bell: iconBell,
  info: iconInfo,
  user: iconUser,
  // --- Jeu DS FORSA (assets/icons/ds) ---
  search: iconSearch,
  cart: iconCart,
  'cart-white': iconCartWhite,
  qr: iconQr,
  package: iconPackage,
  sliders: iconSliders,
  'sliders-horizontal': iconSliders,
  heart: iconHeart,
  globe: iconGlobe,
  menu: iconMenu,
  star: iconStar,
  'star-fill': iconStarFill,
  'bell-white': iconBellWhite,
  'pin-white': iconPinWhite,
  home: iconHome,
  navigation: iconNavigation,
  map: iconMapDs,
  grid: iconGrid,
  'layout-grid': iconGrid,
  'layout-dashboard': iconGrid,
  'list-checks': iconListChecks,
  wallet: iconWallet,
  tag: iconTag,
  minus: iconMinus,
  plus: iconPlus,
  send: iconSend,
  external: iconExternal,
  'external-link': iconExternal,
  laptop: iconLaptop,
  'eye-off': iconEyeOff,
  'zoom-in': iconZoomIn,
  'zoom-out': iconZoomOut,
  rotate: iconRotate,
  'rotate-ccw': iconRotate,
  refreshIcon: iconRefresh,
  'alert-triangle': iconAlertTriangle,
  save: iconSave,
  'chevron-right': iconChevronRight,
} as const;

export type IconName = keyof typeof iconMap;

export interface IconProps extends React.ImgHTMLAttributes<HTMLImageElement> {
  name: IconName;
  size?: number | string;
  className?: string;
  alt?: string;
}

/**
 * Composant Icon : Wrapper standardisé sur les SVG officiels Figma du projet FORSA.
 */
export const Icon: React.FC<IconProps> = ({
  name,
  size = 20,
  className,
  alt = '',
  style,
  ...props
}) => {
  const src = iconMap[name];

  if (!src) {
    console.warn(`[FORSA-UI] Icône manquante : "${name}".`);
    return null;
  }

  const dim = typeof size === 'number' ? `${size}px` : size;

  return (
    <img
      src={src}
      alt={alt}
      aria-hidden={!alt}
      className={cn('inline-block shrink-0 select-none object-contain', className)}
      style={{
        width: dim,
        height: dim,
        ...style,
      }}
      {...props}
    />
  );
};
