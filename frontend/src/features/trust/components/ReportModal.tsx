import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { AlertTriangle, Camera, X, CheckCircle2 } from 'lucide-react';
import { TrustApi, hasAuthSession } from '../services/trustApi';
import { ReportReason } from '../types';

interface ReportModalProps {
  isOpen: boolean;
  onClose: () => void;
  shopId: string;
  offerId?: string;
  reservationId?: string;
  shopName?: string;
  onReported?: (distinctReportsCount: number, autoSuspended: boolean) => void;
}

const REPORT_REASONS: Array<{ value: ReportReason; label: string }> = [
  { value: 'EXPIRED_PRODUCT', label: 'Produit périmé / DLC dépassée' },
  { value: 'SPOILED_FOOD', label: 'Aliment avarié ou impropre à la consommation' },
  { value: 'SHOP_CLOSED', label: 'Boutique fermée durant le créneau de retrait' },
  { value: 'WRONG_QUANTITY', label: 'Quantité ou contenu non conforme' },
  { value: 'HYGIENE_ISSUE', label: 'Problème d’hygiène constaté' },
  { value: 'MISLEADING_OFFER', label: 'Offre trompeuse' },
  { value: 'OTHER', label: 'Autre anomalie' },
];

export const ReportModal: React.FC<ReportModalProps> = ({
  isOpen,
  onClose,
  shopId,
  offerId,
  reservationId,
  shopName,
  onReported,
}) => {
  const navigate = useNavigate();
  const [reason, setReason] = useState<ReportReason>('EXPIRED_PRODUCT');
  const [description, setDescription] = useState('');
  const [photo, setPhoto] = useState<File | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<{
    count: number;
    autoSuspended: boolean;
  } | null>(null);

  if (!isOpen) return null;

  const isAuthenticated = hasAuthSession();

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (!isAuthenticated) {
      navigate(`/login?redirect=${encodeURIComponent(offerId ? `/offers/${offerId}` : '/')}`);
      return;
    }

    if (description.trim().length < 10) {
      setError('Veuillez préciser l’anomalie (minimum 10 caractères).');
      return;
    }

    try {
      setSubmitting(true);
      const res = await TrustApi.createReport({
        shopId,
        offerId,
        reservationId,
        reason,
        description: description.trim(),
        photo,
      });
      setSuccess({
        count: res.distinctReportsCount,
        autoSuspended: res.merchantAutoSuspended,
      });
      onReported?.(res.distinctReportsCount, res.merchantAutoSuspended);
    } catch (err: any) {
      setError(err?.message || 'Impossible d’enregistrer le signalement.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 backdrop-blur-xs p-4">
      <div className="w-full max-w-lg rounded-3xl bg-[#FFFAF0] border border-[#0B2C25]/15 shadow-2xl p-6 sm:p-7 relative">
        <button
          type="button"
          onClick={onClose}
          className="absolute right-5 top-5 p-1.5 rounded-full hover:bg-black/5 text-[#0B2C25]"
          aria-label="Fermer"
        >
          <X className="w-5 h-5" />
        </button>

        <div className="flex items-center gap-3 mb-5">
          <div className="w-11 h-11 rounded-2xl bg-red-100 text-red-700 flex items-center justify-center">
            <AlertTriangle className="w-5 h-5" />
          </div>
          <div>
            <h3 className="text-lg font-bold text-[#0B2C25]">
              Signaler une anomalie
            </h3>
            <p className="text-xs text-[#78847F]">
              {shopName || 'Commerçant'} · Réservé aux clients ayant retiré leur panier
            </p>
          </div>
        </div>

        {!isAuthenticated ? (
          <div className="space-y-4">
            <p className="text-sm text-[#0B2C25]/80">
              Vous devez être connecté avec un compte client ayant effectué un retrait pour signaler ce commerce.
            </p>
            <button
              type="button"
              onClick={() =>
                navigate(`/login?redirect=${encodeURIComponent(offerId ? `/offers/${offerId}` : '/')}`)
              }
              className="forsa-btn-primary w-full py-3 text-sm"
            >
              Se connecter pour signaler
            </button>
          </div>
        ) : success ? (
          <div className="space-y-4 py-2 text-center">
            <span className="mx-auto flex h-16 w-16 items-center justify-center rounded-full bg-[#17664E]/10">
              <CheckCircle2 className="h-9 w-9 text-[#17664E]" />
            </span>
            <h4 className="text-base font-bold text-[#0B2C25]">
              Signalement transmis à l’équipe Modération
            </h4>
            <p className="text-sm text-[#78847F]">
              {success.autoSuspended
                ? 'Le seuil de 5 signalements distincts a été atteint : la boutique a été suspendue automatiquement.'
                : `Signalement enregistré (${success.count}/5 avant suspension automatique).`}
            </p>
            <button
              type="button"
              onClick={onClose}
              className="forsa-btn-primary w-full py-3 text-sm"
            >
              Fermer
            </button>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <span className="block text-xs font-semibold text-[#0B2C25] mb-1.5">
                Motif du signalement
              </span>
              <div
                className="flex flex-wrap gap-2"
                role="radiogroup"
                aria-label="Motif du signalement"
              >
                {REPORT_REASONS.map((r) => {
                  const active = reason === r.value;
                  return (
                    <button
                      key={r.value}
                      type="button"
                      role="radio"
                      aria-checked={active}
                      onClick={() => setReason(r.value)}
                      className={`rounded-full border px-3 py-1.5 text-xs font-semibold transition ${
                        active
                          ? 'border-[#0B2C25] bg-[#0B2C25] text-white'
                          : 'border-[#0B2C25]/15 bg-white text-[#0B2C25]/70 hover:border-[#0B2C25]/40'
                      }`}
                    >
                      {r.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-[#0B2C25] mb-1.5">
                Description détaillée
              </label>
              <textarea
                rows={4}
                required
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Décrivez précisément le problème rencontré lors de votre retrait..."
                className="w-full rounded-2xl bg-white border border-[#0B2C25]/15 p-3.5 text-sm text-[#0B2C25] placeholder:text-[#78847F] focus:outline-none focus:border-[#17664E]"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-[#0B2C25] mb-1.5">
                Photo justificative (optionnelle)
              </label>
              <label className="flex items-center gap-3 px-4 py-3 rounded-2xl bg-white border border-dashed border-[#0B2C25]/25 cursor-pointer hover:border-[#17664E] transition">
                <Camera className="w-5 h-5 text-[#17664E]" />
                <span className="text-xs text-[#0B2C25]/80 truncate">
                  {photo ? photo.name : 'Ajouter une photo (JPEG, PNG, WEBP — max 5 Mo)'}
                </span>
                <input
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  className="hidden"
                  onChange={(e) => setPhoto(e.target.files?.[0] || null)}
                />
              </label>
            </div>

            {error && (
              <p className="text-xs font-medium text-red-600 bg-red-50 border border-red-200 rounded-xl px-3 py-2">
                {error}
              </p>
            )}

            <div className="flex items-center justify-end gap-3 pt-2">
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2.5 rounded-xl text-sm font-medium text-[#0B2C25]/70 hover:bg-black/5"
              >
                Annuler
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="px-5 py-2.5 rounded-xl bg-red-600 hover:bg-red-700 text-white text-sm font-semibold shadow-sm transition disabled:opacity-60"
              >
                {submitting ? 'Envoi...' : 'Envoyer le signalement'}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
};
