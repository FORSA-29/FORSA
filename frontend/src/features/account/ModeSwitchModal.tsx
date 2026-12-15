import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { RefreshCw, User, X, Loader2, ArrowRight } from '../../components/ui/DsIcons';
import { switchUserMode } from '../auth/services/authService';

interface ModeSwitchModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export const ModeSwitchModal: React.FC<ModeSwitchModalProps> = ({ isOpen, onClose }) => {
  const navigate = useNavigate();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  if (!isOpen) return null;

  const handleSwitch = async () => {
    setError('');
    setLoading(true);
    try {
      await switchUserMode('CUSTOMER');
      onClose();
      navigate('/profile');
    } catch (err: any) {
      setError(err?.message || 'Erreur lors du basculement en mode client.');
      setLoading(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[90] flex items-center justify-center bg-black/45 p-4 font-poppins text-[#0B2C25] backdrop-blur-xs"
      data-node-id="1155:25968"
      data-name="Modal — Passer en mode client"
    >
      <div className="relative w-full max-w-[330px] animate-scale-in rounded-[22px] border border-white/70 bg-white/95 p-4 shadow-[0_16px_40px_rgba(11,44,37,0.25)] backdrop-blur-[20px]">
        {/* Close button */}
        <button
          type="button"
          onClick={onClose}
          className="absolute right-3 top-3 cursor-pointer p-0.5 text-stone-400 transition hover:text-stone-700"
          aria-label="Fermer"
        >
          <X className="size-4" />
        </button>

        {/* Header */}
        <div className="mb-3 flex items-center gap-2.5 pr-5">
          <div className="flex size-9 shrink-0 items-center justify-center rounded-full border border-[#dbf0dd] bg-[#eef7ec] text-[#17664e]">
            <RefreshCw className="size-4" />
          </div>
          <div className="min-w-0">
            <h3 className="text-[15px] font-semibold leading-tight text-[#0b2c25]">
              Passer en mode client
            </h3>
            <p className="text-[11px] leading-tight text-[#0b2c25]/70">
              Explorer les paniers et réserver des offres
            </p>
          </div>
        </div>

        {error && (
          <div className="mb-3 rounded-lg border border-[#f2b8b3] bg-[#fdecea] px-2.5 py-2 text-[11px] text-[#b3261e]">
            {error}
          </div>
        )}

        <div className="mb-3 rounded-xl border border-[#dbf0dd] bg-[#eef7ec] px-3 py-2 text-[11px] leading-snug text-[#17664e]">
          <p className="mb-0.5 text-[12px] font-semibold text-[#0b2c25]">
            Basculez facilement entre vos rôles
          </p>
          <p className="text-[10px] text-[#0b2c25]/80">
            Vous pourrez revenir à votre espace commerçant depuis le menu.
          </p>
        </div>

        <div className="mt-3 flex items-center gap-2 border-t border-stone-100 pt-3">
          <button
            type="button"
            onClick={onClose}
            className="flex h-9 flex-1 cursor-pointer items-center justify-center rounded-lg border border-[#0b2c25]/15 text-[12px] font-medium text-[#0b2c25] transition hover:bg-stone-50"
          >
            Annuler
          </button>
          <button
            type="button"
            disabled={loading}
            onClick={handleSwitch}
            className="flex h-9 flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-lg bg-[#0b2c25] text-[11px] font-medium text-white shadow-xs transition hover:bg-[#12443a] disabled:opacity-50"
          >
            {loading ? <Loader2 className="size-3.5 animate-spin" /> : <ArrowRight className="size-3.5" />}
            <span className="truncate">Activer le mode client</span>
          </button>
        </div>
      </div>
    </div>
  );
};
