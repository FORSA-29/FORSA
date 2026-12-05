import React, { useCallback, useEffect, useState } from 'react';
import { Star, AlertTriangle, ShieldCheck } from 'lucide-react';
import { TrustApi } from '../services/trustApi';
import { ReportItem, ReviewItem } from '../types';

export const MyTrustActivityPage: React.FC = () => {
  const [reviews, setReviews] = useState<ReviewItem[]>([]);
  const [reports, setReports] = useState<ReportItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const [revRes, repRes] = await Promise.all([
        TrustApi.getMyReviews(),
        TrustApi.getMyReports(),
      ]);
      setReviews(revRes.reviews);
      setReports(repRes.reports);
      setError(null);
    } catch (err: any) {
      setReviews([]);
      setReports([]);
      setError(
        err?.message || 'Impossible de charger votre historique pour le moment.'
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <div className="min-h-screen bg-[#FFFAF0] text-[#0B2C25] py-8 px-4 sm:px-6">
      <div className="max-w-5xl mx-auto space-y-8">
        <div>
          <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#17664E] bg-[#17664E]/10 px-3 py-1 rounded-full">
            <ShieldCheck className="w-3.5 h-3.5" />
            Espace Client · Confiance & Suivi
          </span>
          <h1 className="text-2xl font-bold mt-2">Mes Avis & Signalements</h1>
        </div>

        {loading ? (
          <p role="status" className="text-sm text-[#78847F]">
            Chargement de votre historique...
          </p>
        ) : error ? (
          <div
            role="alert"
            className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-2xl bg-red-50 border border-red-200 p-4"
          >
            <p className="text-sm text-red-700">
              Impossible de charger votre historique : {error}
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
        ) : (
          <div className="grid lg:grid-cols-2 gap-6">
            {/* My Reviews */}
            <section className="rounded-3xl bg-white border border-[#0B2C25]/10 p-6 space-y-4">
              <h2 className="text-lg font-bold flex items-center gap-2">
                <Star className="w-5 h-5 text-amber-500 fill-amber-400" />
                Mes avis publiés ({reviews.length})
              </h2>
              {reviews.length === 0 ? (
                <p className="text-sm text-[#78847F]">
                  Vous n’avez pas encore publié d’avis après retrait.
                </p>
              ) : (
                <div className="space-y-3">
                  {reviews.map((rev) => (
                    <div
                      key={rev.id}
                      className="rounded-2xl bg-[#FFFAF0] border border-[#0B2C25]/10 p-4 space-y-1.5"
                    >
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-semibold text-[#17664E]">
                          Boutique : {rev.shopId}
                        </span>
                        <span className="text-xs font-bold text-amber-600">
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

            {/* My Reports */}
            <section className="rounded-3xl bg-white border border-[#0B2C25]/10 p-6 space-y-4">
              <h2 className="text-lg font-bold flex items-center gap-2">
                <AlertTriangle className="w-5 h-5 text-red-600" />
                Mes signalements ({reports.length})
              </h2>
              {reports.length === 0 ? (
                <p className="text-sm text-[#78847F]">
                  Aucun signalement soumis pour le moment.
                </p>
              ) : (
                <div className="space-y-3">
                  {reports.map((rep) => (
                    <div
                      key={rep.id}
                      className="rounded-2xl bg-[#FFFAF0] border border-[#0B2C25]/10 p-4 space-y-1.5"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-bold text-red-700 bg-red-50 px-2.5 py-0.5 rounded-full">
                          {rep.reason}
                        </span>
                        <span className="text-[11px] font-semibold px-2.5 py-0.5 rounded-full bg-gray-100">
                          {rep.status}
                        </span>
                      </div>
                      <p className="text-xs text-[#78847F]">Boutique : {rep.shopId}</p>
                      <p className="text-sm text-[#0B2C25]/85">{rep.description}</p>
                      <p className="text-[11px] text-[#78847F]">
                        {new Date(rep.createdAt).toLocaleDateString('fr-FR')}
                      </p>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </div>
        )}
      </div>
    </div>
  );
};

export default MyTrustActivityPage;
