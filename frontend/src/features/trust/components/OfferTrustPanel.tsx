import React, { useState } from 'react';
import { Flag } from 'lucide-react';

import { ReviewSection } from './ReviewSection';
import { ReportModal } from './ReportModal';

interface OfferTrustPanelProps {
  offerId: string;
  shopId: string;
}

/**
 * Panneau MS4 monté sur la page article (slot `TrustPanel` MS2) :
 * avis vérifiés sur ce produit (pas ceux des autres articles du
 * commerçant) + bouton « Signaler » ouvrant la modale de signalement.
 */
export const OfferTrustPanel: React.FC<OfferTrustPanelProps> = ({ offerId, shopId }) => {
  const [reportOpen, setReportOpen] = useState(false);

  return (
    <div className="space-y-3">
      <ReviewSection shopId={shopId} offerId={offerId} />
      <button
        type="button"
        onClick={() => setReportOpen(true)}
        className="inline-flex items-center gap-2 rounded-full border border-[#0B2C25]/15 bg-white px-4 py-2 text-xs font-semibold text-[#0B2C25] transition hover:border-red-300 hover:text-red-700"
      >
        <Flag className="h-3.5 w-3.5" />
        Signaler un problème sur ce produit
      </button>
      <ReportModal
        isOpen={reportOpen}
        onClose={() => setReportOpen(false)}
        shopId={shopId}
        offerId={offerId}
      />
    </div>
  );
};
