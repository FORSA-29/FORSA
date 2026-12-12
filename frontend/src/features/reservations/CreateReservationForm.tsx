import React, { useState } from 'react';
import { ReservationDialog, type OfferDetail, type ReservationCreateParams, type ReservationCreateResult } from './ReservationDialog';
import type { Reservation } from './types';

interface CreateReservationFormProps {
  offer?: OfferDetail;
  onSuccess: (reservation?: Reservation) => void;
  onCancel: () => void;
  onReserve?: (params: ReservationCreateParams) => Promise<ReservationCreateResult>;
}

export const CreateReservationForm: React.FC<CreateReservationFormProps> = ({
  offer,
  onSuccess,
  onCancel,
  onReserve,
}) => {
  const [isOpen, setIsOpen] = useState(true);

  // Aucune offre fictive par défaut : sans offre réelle sélectionnée
  // (depuis une page détail MS2), on n'ouvre pas de formulaire factice.
  if (!offer) return null;

  const handleClose = () => {
    setIsOpen(false);
    onCancel();
  };

  const handleSuccess = (reservation: Reservation) => {
    onSuccess(reservation);
  };

  return (
    <ReservationDialog
      isOpen={isOpen}
      offer={offer}
      onClose={handleClose}
      onSuccess={handleSuccess}
      onViewReceipt={handleSuccess}
      onNavigateToReservations={handleClose}
      onReserve={onReserve}
    />
  );
};

export default CreateReservationForm;
