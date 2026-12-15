import React from 'react';
import { cn } from './cn';

export interface ForsaLogoProps {
  /** 'dark' sur fond clair (texte vert FORSA), 'light' sur fond sombre (texte blanc) */
  tone?: 'dark' | 'light';
  className?: string;
}

/**
 * Logo FORSA unique du site : wordmark gras letter-spacing + point jaune.
 * Utilisé dans les sidebars, la barre mobile et les pages d'authentification
 * pour que la marque soit identique partout. La taille se pilote via
 * `className` (text-[..px] / sm:text-[..px]).
 */
export const ForsaLogo: React.FC<ForsaLogoProps> = ({ tone = 'dark', className }) => (
  <span
    className={cn(
      'font-extrabold tracking-[0.08em]',
      tone === 'light' ? 'text-white' : 'text-[#0B2C25]',
      className,
    )}
  >
    FORSA<span className={tone === 'light' ? 'text-[#EDBD4D]' : 'text-[#C9930A]'}>.</span>
  </span>
);

export default ForsaLogo;
