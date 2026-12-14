// frontend/src/features/notifications/HeaderBellButton.tsx
// Cloche d'en-tête UNIQUE du site (design system) : même taille partout —
// bouton 44px, glyphe 24px — avec le vrai badge non-lues MS5 (plus de faux
// point « toujours non lu » des anciens en-têtes Figma).
import React from 'react';
import { useNavigate } from 'react-router-dom';
import { Bell } from '../../components/ui/DsIcons';
import { cn } from '../../components/ui/cn';
import { useUnreadCount } from './useUnreadCount';

interface HeaderBellButtonProps {
  /** Route de la page Notifications (client ou commerçant). */
  to: string;
  /**
   * true dans les en-têtes mobiles sombres (fond vert FORSA des layouts) :
   * glyphe blanc et survol clair au lieu de survol noir.
   */
  dark?: boolean;
  /**
   * true dans la barre du haut mobile compacte : bouton 40px / glyphe 20px
   * (aligné sur la pill localisation), au lieu du 44px/24px standard du site.
   */
  compact?: boolean;
  className?: string;
}

export const HeaderBellButton: React.FC<HeaderBellButtonProps> = ({ to, dark = false, compact = false, className = '' }) => {
  const navigate = useNavigate();
  const unreadCount = useUnreadCount();

  return (
    <button
      type="button"
      onClick={() => navigate(to)}
      aria-label={`Notifications${unreadCount > 0 ? ` (${unreadCount} non lues)` : ''}`}
      title="Notifications"
      className={cn(
        compact
          ? 'relative size-10 shrink-0 cursor-pointer items-center justify-center rounded-full transition'
          : 'relative size-11 shrink-0 cursor-pointer items-center justify-center rounded-full transition',
        dark ? 'text-white hover:bg-white/10' : 'hover:bg-black/5',
        // 'hidden md:flex' (en-têtes desktop-only) remplace le 'flex' par défaut.
        className?.includes('hidden') ? '' : 'flex',
        className,
      )}
    >
      <Bell size={compact ? 20 : 24} strokeWidth={1.8} />
      {unreadCount > 0 && (
        <span className="absolute right-0.5 top-0.5 flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-[#EDBD4D] px-1 text-[10px] font-bold text-[#0B2C25]">
          {unreadCount > 99 ? '99+' : unreadCount}
        </span>
      )}
    </button>
  );
};

export default HeaderBellButton;
