import React, { useEffect, useState } from 'react';
import { BackButton } from '../../components/ui';
import { useNavigate } from 'react-router-dom';
import { getCurrentUser, getStoredUser, updateUserProfile } from '../auth/services/authService';
import {
  figmaHeaderBell,
  figmaUnreadIndicator,
  figmaCardBell,
  figmaTickSave,
  figmaTickPill,
} from '../profile/figmaAssets';
import iconInfo from '../../assets/icons/information-circle.svg';

function getInitials(label: string): string {
  const parts = (label || 'FR').trim().split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    return (parts[0][0] + parts[1][0]).toUpperCase();
  }
  return (parts[0]?.slice(0, 2) || 'FR').toUpperCase();
}

export const MerchantPreferencesPage: React.FC = () => {
  const navigate = useNavigate();

  const cachedUser = getStoredUser();
  const [notifs, setNotifs] = useState(() => ({
    emailReservations: cachedUser?.preferences?.pushEnabled !== false,
    reminderAlerts: cachedUser?.preferences?.telegramNotifications !== false,
    newReviews: true,
    expiringOffers: false,
  }));
  const [userMeta, setUserMeta] = useState(() => ({
    avatarUrl: cachedUser?.avatarUrl || '',
    label: cachedUser?.shop?.name || cachedUser?.fullName || '',
  }));
  const [savedSuccess, setSavedSuccess] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let mounted = true;
    getCurrentUser()
      .then((user) => {
        if (!mounted || !user) return;
        setUserMeta({
          avatarUrl: user.avatarUrl || '',
          label: user.shop?.name || user.fullName || '',
        });
        if (user.preferences) {
          setNotifs((prev) => ({
            ...prev,
            emailReservations: user.preferences?.pushEnabled !== false,
            reminderAlerts: user.preferences?.telegramNotifications !== false,
          }));
        }
      })
      .catch(() => {});
    return () => {
      mounted = false;
    };
  }, []);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    try {
      await updateUserProfile({
        pushEnabled: notifs.emailReservations,
        telegramNotifications: notifs.reminderAlerts,
      });
      setSavedSuccess(true);
      setTimeout(() => navigate('/merchant/account'), 1000);
    } catch (err: any) {
      setError(err?.message || 'Impossible d’enregistrer vos préférences.');
    }
  };

  return (
    <div
      className="max-w-[1120px] mx-auto pb-16 font-poppins text-[#0B2C25]"
      data-node-id="1:14412"
      data-name="Desktop · Mon compte — Préférences & notifications"
    >
      {/* En-tête Figma (1:14435) */}
      <header className="flex items-start justify-between mb-8" data-node-id="1:14435">
        <div data-node-id="1:14436">
          <BackButton label="Retour à mon compte" to="/merchant/account" className="mb-3" />
          <h1 className="text-[26px] font-bold leading-tight tracking-tight sm:text-[30px] text-[#0b2c25]" data-node-id="1:14438">
            Préférences &amp; notifications
          </h1>
          <p className="text-lg lg:text-[20px] text-[#0b2c25]/80 mt-1" data-node-id="1:14439">
            Choisissez comment FORSA vous tient informé
          </p>
        </div>

        <div className="flex items-center gap-4 pt-2" data-node-id="1:14440">
          <button
            type="button"
            onClick={() => navigate('/merchant/notifications')}
            className="relative size-[42px] rounded-full flex items-center justify-center cursor-pointer hover:bg-white/60 transition"
            aria-label="Notifications"
            title="Notifications"
            data-node-id="1:14441"
          >
            <img src={figmaHeaderBell} alt="" className="size-[22px] shrink-0" />
            <img src={figmaUnreadIndicator} alt="" className="absolute top-[8px] left-[27px] size-[7px]" />
          </button>
          <button
            type="button"
            onClick={() => navigate('/merchant/account')}
            aria-label="Mon compte"
            title="Mon compte"
            className="flex size-[48px] shrink-0 cursor-pointer items-center justify-center overflow-hidden rounded-full bg-[#0B2C25] border border-black/5 text-white font-bold text-sm shadow-xs transition hover:opacity-90"
            data-node-id="1:14442"
          >
            {userMeta.avatarUrl ? (
              <img src={userMeta.avatarUrl} alt="" className="size-full object-cover" />
            ) : (
              getInitials(userMeta.label)
            )}
          </button>
        </div>
      </header>

      {error && (
        <div className="mb-6 p-4 rounded-2xl bg-[#fdecea] border border-[#f2b8b3] text-[#b3261e] text-sm">
          {error}
        </div>
      )}

      {savedSuccess && (
        <div className="mb-6 p-4 rounded-2xl bg-[#17664e] text-white flex items-center gap-3 animate-fade-in">
          <img src={figmaTickPill} alt="" className="size-5 shrink-0" />
          <p className="font-medium text-sm">Préférences enregistrées avec succès !</p>
        </div>
      )}

      {/* Grille Colonnes Figma (1:14444) */}
      <form onSubmit={handleSubmit} className="flex flex-col gap-8">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-7 items-start" data-node-id="1:14444">
          {/* Colonne Gauche (7 cols) : Notifications (1:14445) */}
          <div
            className="lg:col-span-7 bg-white border-[1.5px] border-[#dbf0dd] rounded-[24px] p-7 shadow-xs flex flex-col gap-5.5"
            data-node-id="1:14445"
          >
            <div className="flex items-center gap-3.5 pb-2" data-node-id="1:14446">
              <div className="size-10 rounded-full bg-[#eef7ec] border border-[#dbf0dd] flex items-center justify-center" data-node-id="1:14447">
                <img src={figmaCardBell} alt="" className="size-5" />
              </div>
              <h2 className="font-medium text-xl text-[#0b2c25]" data-node-id="1:14449">
                Notifications
              </h2>
            </div>

            <div className="flex flex-col gap-4.5" data-node-id="1:14450">
              {/* Ligne 1 : Notifications par e-mail */}
              <div className="flex items-center justify-between py-2 border-b border-[#e8ebdf]/60" data-node-id="1:14451">
                <div className="max-w-[80%]" data-node-id="1:14452">
                  <p className="font-medium text-sm text-[#0b2c25]" data-node-id="1:14453">
                    Notifications par e-mail
                  </p>
                  <p className="text-xs text-[#0b2c25]/65 mt-0.5" data-node-id="1:14454">
                    Restez informé de vos réservations et nouveaux avis.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setNotifs({ ...notifs, emailReservations: !notifs.emailReservations })}
                  className={`w-12 h-7 rounded-full transition-colors relative cursor-pointer p-0.5 ${
                    notifs.emailReservations ? 'bg-[#17664e]' : 'bg-[#d9d9d9]'
                  }`}
                  aria-label="Toggle notifications par e-mail"
                >
                  <div
                    className={`size-6 rounded-full bg-white shadow-xs transition-transform ${
                      notifs.emailReservations ? 'translate-x-5' : 'translate-x-0'
                    }`}
                  />
                </button>
              </div>

              {/* Ligne 2 : Alertes de rappel */}
              <div className="flex items-center justify-between py-2 border-b border-[#e8ebdf]/60" data-node-id="1:14458">
                <div className="max-w-[80%]" data-node-id="1:14459">
                  <p className="font-medium text-sm text-[#0b2c25]" data-node-id="1:14460">
                    Alertes de rappel
                  </p>
                  <p className="text-xs text-[#0b2c25]/65 mt-0.5" data-node-id="1:14461">
                    Rappel sur les dates de retrait de vos réservations.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setNotifs({ ...notifs, reminderAlerts: !notifs.reminderAlerts })}
                  className={`w-12 h-7 rounded-full transition-colors relative cursor-pointer p-0.5 ${
                    notifs.reminderAlerts ? 'bg-[#17664e]' : 'bg-[#d9d9d9]'
                  }`}
                  aria-label="Toggle alertes de rappel"
                >
                  <div
                    className={`size-6 rounded-full bg-white shadow-xs transition-transform ${
                      notifs.reminderAlerts ? 'translate-x-5' : 'translate-x-0'
                    }`}
                  />
                </button>
              </div>

              {/* Ligne 3 : Nouveaux avis clients */}
              <div className="flex items-center justify-between py-2 border-b border-[#e8ebdf]/60" data-node-id="1:14465">
                <div className="max-w-[80%]" data-node-id="1:14466">
                  <p className="font-medium text-sm text-[#0b2c25]" data-node-id="1:14467">
                    Nouveaux avis clients
                  </p>
                  <p className="text-xs text-[#0b2c25]/65 mt-0.5" data-node-id="1:14468">
                    Soyez alerté dès qu’un client laisse un avis.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setNotifs({ ...notifs, newReviews: !notifs.newReviews })}
                  className={`w-12 h-7 rounded-full transition-colors relative cursor-pointer p-0.5 ${
                    notifs.newReviews ? 'bg-[#17664e]' : 'bg-[#d9d9d9]'
                  }`}
                  aria-label="Toggle nouveaux avis clients"
                >
                  <div
                    className={`size-6 rounded-full bg-white shadow-xs transition-transform ${
                      notifs.newReviews ? 'translate-x-5' : 'translate-x-0'
                    }`}
                  />
                </button>
              </div>

              {/* Ligne 4 : Offres bientôt terminées */}
              <div className="flex items-center justify-between py-2" data-node-id="1:14472">
                <div className="max-w-[80%]" data-node-id="1:14473">
                  <p className="font-medium text-sm text-[#0b2c25]" data-node-id="1:14474">
                    Offres bientôt terminées
                  </p>
                  <p className="text-xs text-[#0b2c25]/65 mt-0.5" data-node-id="1:14475">
                    Rappel avant la fin du créneau de retrait de vos offres.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setNotifs({ ...notifs, expiringOffers: !notifs.expiringOffers })}
                  className={`w-12 h-7 rounded-full transition-colors relative cursor-pointer p-0.5 ${
                    notifs.expiringOffers ? 'bg-[#17664e]' : 'bg-[#d9d9d9]'
                  }`}
                  aria-label="Toggle offres bientôt terminées"
                >
                  <div
                    className={`size-6 rounded-full bg-white shadow-xs transition-transform ${
                      notifs.expiringOffers ? 'translate-x-5' : 'translate-x-0'
                    }`}
                  />
                </button>
              </div>
            </div>
          </div>

          {/* Colonne Droite (5 cols) : À savoir (1:14478) */}
          <div
            className="lg:col-span-5 bg-white border-[1.5px] border-[#dbf0dd] rounded-[24px] p-7 shadow-xs flex flex-col gap-5.5"
            data-node-id="1:14478"
          >
            <div className="flex items-center gap-3.5 pb-2" data-node-id="1:14479">
              <div className="size-10 rounded-full bg-[#eef7ec] border border-[#dbf0dd] flex items-center justify-center" data-node-id="1:14480">
                <img src={iconInfo} alt="" className="size-5" />
              </div>
              <h2 className="font-medium text-xl text-[#0b2c25]" data-node-id="1:14482">
                À savoir
              </h2>
            </div>

            <div className="flex flex-col gap-4" data-node-id="1:14483">
              <p className="text-sm text-[#0b2c25]/80 leading-relaxed" data-node-id="1:14484">
                Les messages importants (validation du compte, sécurité) sont toujours envoyés, même si vous désactivez les notifications.
              </p>
              <div>
                <span className="inline-block bg-[#eef7ec] text-[#17664e] border border-[#dbf0dd] font-semibold text-xs px-3 py-1 rounded-full" data-node-id="1:14485">
                  Toujours actives
                </span>
              </div>
            </div>
          </div>
        </div>

        {/* Actions Figma (1:14487) */}
        <div className="flex items-center justify-end gap-3.5 pt-2" data-node-id="1:14487">
          <button
            type="button"
            onClick={() => navigate('/merchant/account')}
            className="h-[54px] px-[26px] bg-white border-[1.5px] border-[#0b2c25] rounded-[14px] text-[15px] font-medium text-[#0b2c25] hover:bg-stone-50 cursor-pointer transition-all"
            data-node-id="1:14488"
          >
            Annuler
          </button>
          <button
            type="submit"
            className="h-[51px] px-[26px] bg-[#0b2c25] hover:bg-[#17664e] rounded-[14px] text-[15px] font-medium text-white flex items-center gap-2.5 cursor-pointer transition-all shadow-xs"
            data-node-id="1:14490"
          >
            <img src={figmaTickSave} alt="" className="size-4.5" />
            <span>Enregistrer les préférences</span>
          </button>
        </div>
      </form>
    </div>
  );
};
