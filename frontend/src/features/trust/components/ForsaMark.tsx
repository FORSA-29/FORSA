import React from 'react';

/**
 * Wordmark FORSA (texte + point jaune #EDBD4D), autonome pour que la
 * feature trust reste identique sur les branches mse4 et devops.
 */
export const ForsaMark: React.FC<{ className?: string }> = ({ className = '' }) => (
  <span
    className={`inline-flex items-baseline font-extrabold tracking-[0.22em] ${className}`}
    aria-label="FORSA"
  >
    FORSA<span className="text-[#EDBD4D]">.</span>
  </span>
);
