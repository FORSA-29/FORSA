import React from 'react';
import { Link } from 'react-router-dom';
import { MapPin, Store } from '../ui/DsIcons';
import { HeaderBellButton } from '../../features/notifications/HeaderBellButton';
import { ForsaLogo } from '../ui/ForsaLogo';

export interface MobileTopBarProps {
  /** Destination du logo FORSA */
  logoTo: string;
  /** Page Notifications de l'espace courant */
  bellTo: string;
  /** Page profil/compte au clic sur l'avatar */
  profileTo: string;
  avatarUrl?: string | null;
  initials?: string;
  displayName?: string;
  /** Pastille localisation (espace client) : ville + destination */
  locationLabel?: string;
  locationTo?: string;
  /** Accès rapide boutique (espace marchand) */
  shopTo?: string;
  /** Visiteur non connecté : bouton Connexion à la place de l'avatar */
  guest?: boolean;
}

/**
 * Barre du haut mobile FORSA (unique, utilisée par les layouts client et
 * marchand ainsi que les pleins écrans comme la page ticket) :
 * fond crème translucide collé en haut, logo FORSA avec point jaune,
 * localisation en pill blanche avec le nom de la ville, cloche et boutique
 * dans des ronds blancs bordés (badge non-lues MS5), avatar 40px anneau vert.
 * Barre compacte : tous les éléments font 40px (hauteur de la pill) et la
 * pill est tronquable (min-w-0), donc rien ne déborde sur petit écran ;
 * la localisation de la boutique
 * marchande n'apparaît jamais ici (adresse verrouillée, cf. MerchantLayout).
 */
export const MobileTopBar: React.FC<MobileTopBarProps> = ({
  logoTo,
  bellTo,
  profileTo,
  avatarUrl,
  initials,
  displayName,
  locationLabel,
  locationTo,
  shopTo,
  guest = false,
}) => (
  <header className="sticky top-0 z-40 flex items-center justify-between gap-3 border-b border-[#E9EDDC] bg-[#FFFAF0]/95 px-4 py-2.5 backdrop-blur-md md:hidden">
    <Link to={logoTo} aria-label="FORSA — Accueil" className="shrink-0">
      <ForsaLogo className="text-[19px]" />
    </Link>

    <div className="flex min-w-0 items-center gap-2">
      {locationTo && (
        <Link
          to={locationTo}
          aria-label="Modifier ma localisation"
          title="Modifier ma localisation"
          className="flex h-10 min-w-0 max-w-[118px] items-center gap-1.5 rounded-full border border-[#DBF0DD] bg-white px-3 shadow-xs transition hover:bg-[#F4F7ED] min-[400px]:max-w-[152px]"
        >
          <MapPin size={16} className="shrink-0 text-[#17664E]" />
          {/* Ville seule (avant la virgule du libellé complet) : pas de
              coupure au milieu d'un mot quand l'écran est étroit. La pill
              est min-w-0/tronquable : cloche et avatar ne débordent jamais. */}
          <span className="min-w-0 truncate text-[11.5px] font-semibold text-[#0B2C25]">
            {(locationLabel || 'Ma localisation').split(',')[0].trim()}
          </span>
        </Link>
      )}

      {shopTo && (
        <Link
          to={shopTo}
          aria-label="Ma boutique"
          title="Ma boutique"
          className="flex size-10 shrink-0 items-center justify-center rounded-full border border-[#DBF0DD] bg-white text-[#0B2C25] shadow-xs transition hover:bg-[#F4F7ED]"
        >
          <Store size={18} />
        </Link>
      )}

      {/* Cloche du site (compacte 40px dans cette barre, badge non-lues MS5) */}
      <div className="flex size-10 shrink-0 items-center justify-center rounded-full border border-[#DBF0DD] bg-white shadow-xs">
        <HeaderBellButton to={bellTo} compact />
      </div>

      {guest ? (
        <Link
          to="/login"
          aria-label="Se connecter"
          title="Se connecter"
          className="flex h-9 shrink-0 items-center justify-center rounded-full bg-[#0B2C25] px-3.5 text-[11px] font-bold text-white shadow-xs transition hover:bg-[#17664E]"
        >
          Connexion
        </Link>
      ) : (
        <Link
          to={profileTo}
          aria-label="Mon profil"
          title="Mon profil"
          className="flex size-10 shrink-0 items-center justify-center overflow-hidden rounded-full bg-[#0B2C25] text-xs font-bold text-white ring-2 ring-[#17664E]/30 ring-offset-2 ring-offset-[#FFFAF0] transition hover:opacity-90"
        >
          {avatarUrl ? (
            <img src={avatarUrl} alt={displayName || 'Mon profil'} className="size-full object-cover" />
          ) : (
            initials
          )}
        </Link>
      )}
    </div>
  </header>
);

export default MobileTopBar;
