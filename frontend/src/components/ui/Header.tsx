import React from 'react';
import { useNavigate } from 'react-router-dom';
import { cn } from './cn';
import { Avatar } from './Avatar';
import { BackButton } from './BackButton';
import { Bell } from './DsIcons';
import { useUnreadCount } from '../../features/notifications/useUnreadCount';
import { getStoredUser } from '../../features/auth/services/authService';

export interface HeaderProps {
  /** Libellé du bouton retour affiché à la place du fil d'Ariane (Desktop) */
  backLabel?: string;
  /** Route cible du bouton retour ; si absente, retour à la page précédente */
  backTo?: string;
  /** Titre principal (H1) */
  title: string;
  /** Sous-titre Desktop */
  subtitle?: string;
  /** Sous-titre Mobile (optionnel si différent du desktop) */
  mobileSubtitle?: string;
  /** Callback lors du clic sur le bouton retour mobile */
  onBack?: () => void;
  /** Actions personnalisées affichées à droite */
  actions?: React.ReactNode;
  /** Avatar utilisateur optionnel */
  userAvatar?: {
    name?: string;
    src?: string | null;
  };
  /** Affichage de l'icône notification */
  hasNotifications?: boolean;
  /** Callback clic notifications */
  onNotificationClick?: () => void;
  /** Callback clic avatar (par défaut : profil de l'espace courant) */
  onAvatarClick?: () => void;
  className?: string;
}

/**
 * Composant Header responsive unifié (norme design system du site) :
 * - Desktop : Bouton retour pill, Titre H1 30px Bold, Sous-titre 20px Regular,
 *   zone profil droite (cloche 44px/glyphe 24px + avatar 44px).
 * - Mobile : Bouton retour rond 40px, Titre H1 19px Bold, Sous-titre 13px Regular.
 */
export const Header: React.FC<HeaderProps> = ({
  backLabel,
  backTo,
  title,
  subtitle,
  mobileSubtitle,
  onBack,
  actions,
  userAvatar,
  hasNotifications,
  onNotificationClick,
  onAvatarClick,
  className,
}) => {
  const navigate = useNavigate();
  // Badge non-lues MS5 : même compteur que la cloche unique du site.
  const unreadCount = useUnreadCount();

  // Cloche : page Notifications de l'espace courant (client ou commerçant).
  const handleBellClick =
    onNotificationClick ||
    (() => {
      const user = getStoredUser();
      if (user?.activeMode === 'merchant') {
        navigate('/merchant/notifications');
      } else {
        navigate('/notifications');
      }
    });

  // Avatar (photo réelle du profil MS1) : clic -> profil de l'espace courant.
  const handleAvatarClick =
    onAvatarClick ||
    (() => {
      const user = getStoredUser();
      if (user?.activeMode === 'merchant') {
        navigate('/merchant/account');
      } else {
        navigate('/profile');
      }
    });

  return (
    <header className={cn('w-full', className)}>
      {/* Version Desktop (md+) */}
      <div className="hidden md:flex flex-col gap-2">
        <div className="flex items-start justify-between gap-6">
          <div className="max-w-3xl">
            {/* Flèche retour sur la même ligne que le titre (desktop comme mobile) */}
            <div className="flex items-center gap-3">
              {backLabel && <BackButton label={backLabel} to={backTo} />}
              <h1 className="text-[19px] font-bold leading-tight tracking-tight text-ui-ink sm:text-[30px]">
                {title}
              </h1>
            </div>
            {subtitle && (
              <p className="text-[20px] font-normal text-ui-text-80 mt-2 leading-snug">
                {subtitle}
              </p>
            )}
          </div>
          <div className="flex items-center gap-4 shrink-0 pt-2">
            {actions}
            {hasNotifications && (
              <button
                type="button"
                onClick={handleBellClick}
                aria-label={`Notifications${unreadCount > 0 ? ` (${unreadCount} non lues)` : ''}`}
                title="Notifications"
                className="relative w-11 h-11 flex items-center justify-center rounded-full hover:bg-black/5 transition-colors cursor-pointer"
              >
                <Bell size={24} strokeWidth={1.8} />
                {unreadCount > 0 && (
                  <span className="absolute right-0.5 top-0.5 flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-[#EDBD4D] px-1 text-[10px] font-bold text-[#0B2C25]">
                    {unreadCount > 99 ? '99+' : unreadCount}
                  </span>
                )}
              </button>
            )}
            {userAvatar && (
              <button
                type="button"
                onClick={handleAvatarClick}
                aria-label="Mon profil"
                title="Mon profil"
                className="shrink-0 cursor-pointer rounded-full transition hover:opacity-90"
              >
                <Avatar name={userAvatar.name} src={userAvatar.src} size={44} />
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Version Mobile (< md) */}
      <div className="md:hidden flex items-center gap-3.5">
        {onBack && (
          <button
            type="button"
            onClick={onBack}
            aria-label="Retour"
            className="w-10 h-10 rounded-full bg-white border border-ui-field-border flex items-center justify-center shrink-0 cursor-pointer shadow-sm active:scale-95 transition-transform"
          >
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M19 12H5M12 19l-7-7 7-7" />
            </svg>
          </button>
        )}
        <div className="min-w-0 flex-1">
          <h1 className="text-[19px] font-bold leading-tight tracking-tight text-ui-ink truncate">
            {title}
          </h1>
          {(mobileSubtitle || subtitle) && (
            <p className="text-[13px] font-normal text-ui-text-70 leading-normal truncate mt-0.5">
              {mobileSubtitle || subtitle}
            </p>
          )}
        </div>
        {actions && <div className="shrink-0">{actions}</div>}
      </div>
    </header>
  );
};
