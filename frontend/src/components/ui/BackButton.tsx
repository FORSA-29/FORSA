import React from 'react';
import { useNavigate } from 'react-router-dom';
import { cn } from './cn';

export interface BackButtonProps {
  /** Libellé affiché, ex. « Retour à mon profil » */
  label: string;
  /**
   * Route cible du bouton.
   * Si absente, le bouton revient à la page précédente (historique).
   */
  to?: string;
  /** Callback personnalisé au clic (prioritaire sur `to` / historique) */
  onClick?: () => void;
  /** Taille du bouton */
  size?: 'sm' | 'md';
  className?: string;
}

/**
 * Bouton retour pill (remplace les fils d'Ariane).
 * Style Figma : fond blanc, bordure fine, flèche gauche + libellé.
 */
export const BackButton: React.FC<BackButtonProps> = ({
  label,
  to,
  onClick,
  size = 'md',
  className,
}) => {
  const navigate = useNavigate();

  const handleClick = () => {
    if (onClick) onClick();
    else if (to) navigate(to);
    else navigate(-1);
  };

  return (
    <button
      type="button"
      onClick={handleClick}
      className={cn(
        'group inline-flex w-fit items-center gap-2.5 rounded-full border-[1.5px] border-[#0b2c25] bg-white font-semibold text-[#0b2c25] shadow-xs transition hover:bg-[#0b2c25]/5 active:scale-[0.98] cursor-pointer',
        size === 'sm' ? 'px-4 py-1.5 text-[13px]' : 'px-5 py-2.5 text-sm',
        className,
      )}
    >
      <svg
        width="18"
        height="18"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2.5"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
        className="shrink-0 transition-transform group-hover:-translate-x-0.5"
      >
        <path d="M19 12H5M12 19l-7-7 7-7" />
      </svg>
      <span>{label}</span>
    </button>
  );
};

export default BackButton;
