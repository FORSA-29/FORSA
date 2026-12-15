import React, { useCallback, useEffect, useState } from 'react';
import { Star, MessageSquare } from 'lucide-react';
import { TrustApi } from '../services/trustApi';
import { MerchantReviewsData } from '../types';

export const MerchantReviewsPage: React.FC = () => {
  const [data, setData] = useState<MerchantReviewsData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await TrustApi.getMerchantReceivedReviews();
      setData(res);
      setError(null);
    } catch (err: any) {
      setData(null);
      const rawMessage: string = err?.message || '';
      // MS4 répond en anglais quand le token n'a pas le rôle effectif
      // commerçant (« Role 'CUSTOMER' cannot access this resource. ») :
      // le garde de route bascule normalement la session en mode
      // commerçant avant cette page ; ce repli évite d'exposer le message
      // technique brut si la bascule a échoué.
      setError(
        /cannot access this resource/i.test(rawMessage)
          ? 'Votre session n’est pas en mode commerçant. Reconnectez-vous en mode commerçant puis réessayez.'
          : rawMessage || 'Impossible de charger les avis reçus pour le moment.'
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <div className="mx-auto w-full max-w-5xl space-y-6 text-[#0B2C25]">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wider text-[#17664E]">
            Espace Commerçant · Réputation
          </p>
          <h1 className="mt-1 text-[22px] font-extrabold tracking-tight sm:text-[28px]">Avis clients reçus</h1>
        </div>

        {loading ? (
          <p role="status" className="text-sm text-[#78847F]">
            Chargement des avis reçus...
          </p>
        ) : error ? (
          <div
            role="alert"
            className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-2xl bg-red-50 border border-red-200 p-4"
          >
            <p className="text-sm text-red-700">
              Impossible de charger les avis reçus : {error}
            </p>
            <button
              type="button"
              onClick={() => {
                setLoading(true);
                setError(null);
                void load();
              }}
              className="px-4 py-2 rounded-xl border border-red-300 text-xs font-semibold text-red-700 hover:bg-red-100 transition shrink-0"
            >
              Réessayer
            </button>
          </div>
        ) : data ? (
          <>
            <section className="grid sm:grid-cols-3 gap-4">
              <div className="flex flex-col items-center justify-center rounded-3xl bg-[#0B2C25] p-5 text-center">
                <div className="flex items-center gap-1.5">
                  <Star className="h-7 w-7 fill-[#EDBD4D] text-[#EDBD4D]" />
                  <span className="text-4xl font-extrabold text-white">
                    {data.summary.averageRating.toFixed(1)}
                  </span>
                  <span className="text-sm font-bold text-white/60">/ 5</span>
                </div>
                <p className="mt-1 text-xs text-white/70">
                  Basé sur {data.summary.totalReviews} avis vérifié(s)
                </p>
              </div>

              <div className="sm:col-span-2 rounded-3xl bg-white border border-[#0B2C25]/10 p-5 space-y-2">
                {data.breakdown.map((row) => {
                  const pct =
                    data.summary.totalReviews > 0
                      ? Math.round((row.count / data.summary.totalReviews) * 100)
                      : 0;
                  return (
                    <div key={row.stars} className="flex items-center gap-3 text-xs">
                      <span className="w-10 font-semibold">{row.stars} ★</span>
                      <div className="flex-1 h-2 rounded-full bg-[#0B2C25]/10 overflow-hidden">
                        <div
                          className="h-full bg-[#EDBD4D] rounded-full"
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                      <span className="w-8 text-right text-[#78847F]">{row.count}</span>
                    </div>
                  );
                })}
              </div>
            </section>

            <section className="rounded-3xl bg-white border border-[#0B2C25]/10 p-6 space-y-4">
              <h2 className="text-lg font-bold flex items-center gap-2">
                <MessageSquare className="w-5 h-5 text-[#17664E]" />
                Commentaires vérifiés ({data.reviews.length})
              </h2>
              {data.reviews.length === 0 ? (
                <p className="text-sm text-[#78847F]">
                  Aucun avis client reçu pour votre boutique pour le moment.
                </p>
              ) : (
                <div className="space-y-3">
                  {data.reviews.map((rev) => (
                    <div
                      key={rev.id}
                      className="rounded-2xl bg-[#FFFAF0] border border-[#0B2C25]/10 p-4 space-y-1.5"
                    >
                      <div className="flex items-center justify-between">
                        <span className="flex items-center gap-2.5">
                          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[#0B2C25] text-xs font-bold text-white">
                            {(rev.displayName || rev.customerName || 'C').charAt(0).toUpperCase()}
                          </span>
                          <span>
                            <span className="block text-sm font-semibold">
                              {rev.displayName || rev.customerName || 'Client FORSA'}
                            </span>
                            <span className="block text-[11px] text-[#78847F]">
                              Achat vérifié
                            </span>
                          </span>
                        </span>
                        <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-[#EDBD4D]/20 px-2.5 py-1 text-xs font-bold text-[#0B2C25]">
                          {rev.rating} / 5 ★
                        </span>
                      </div>
                      {rev.comment && (
                        <p className="text-sm text-[#0B2C25]/85">{rev.comment}</p>
                      )}
                      <p className="text-[11px] text-[#78847F]">
                        {new Date(rev.createdAt).toLocaleDateString('fr-FR')}
                      </p>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </>
        ) : null}
    </div>
  );
};

export default MerchantReviewsPage;
