import React from 'react';
import { BackButton } from '../../components/ui';
import { Link, useNavigate } from 'react-router-dom';
import { Check, Clock } from '../../components/ui/DsIcons';
import iconeBell from '../../assets/icons/figma/icone-bell.svg';
import { useMs1Profile, headerInitials } from '../reservations/useMs1Profile';

export const MerchantPendingPage: React.FC = () => {
  const navigate = useNavigate();
  // Avatar réel du profil MS1 (initiales réelles en secours, plus de « MG » fictif)
  const profileUser = useMs1Profile();
  const [avatarError, setAvatarError] = React.useState(false);
  React.useEffect(() => {
    setAvatarError(false);
  }, [profileUser?.avatarUrl]);

  return (
    <div
      className="max-w-[1120px] mx-auto pb-16 font-poppins text-[#0B2C25]"
      data-node-id="1:1143"
      data-name="Desktop · MS1 — Compte commerçant en attente de validation"
    >
      {/* En-tête Figma (1:1165) */}
      <header className="flex items-start justify-between mb-8" data-node-id="1:1165">
        <div data-node-id="1:1166">
          <div className="flex items-center gap-3">
            <BackButton label="Retour à mon compte" to="/merchant/account" />
            <h1 className="text-[19px] font-bold leading-tight tracking-tight sm:text-[30px] text-[#0b2c25]" data-node-id="1:1168">
              Ajouter une offre
            </h1>
          </div>
          <p className="text-lg lg:text-[20px] text-[#0b2c25]/80 mt-1" data-node-id="1:1169">
            Votre compte doit être validé avant de publier
          </p>
        </div>

        <div className="flex items-center gap-4 pt-2" data-node-id="1:1170">
          <button
            type="button"
            onClick={() => navigate('/merchant/notifications')}
            className="size-12 rounded-full bg-white border border-[#dbf0dd] flex items-center justify-center text-[#0b2c25] hover:bg-stone-50 cursor-pointer transition-colors shadow-xs"
            aria-label="Notifications"
            title="Notifications"
            data-node-id="1:1171"
          >
            <img src={iconeBell} alt="" className="size-5" />
          </button>
          <button
            type="button"
            onClick={() => navigate('/merchant/account')}
            aria-label="Mon compte"
            title="Mon compte"
            className="flex size-12 shrink-0 cursor-pointer items-center justify-center overflow-hidden rounded-full bg-[#0b2c25] border border-[#dbf0dd] text-white font-semibold text-base shadow-xs transition hover:opacity-90"
            data-node-id="1:1172"
          >
            {profileUser?.avatarUrl && !avatarError ? (
              <img
                src={profileUser.avatarUrl}
                alt={profileUser.fullName || 'Mon compte'}
                className="size-full object-cover"
                onError={() => setAvatarError(true)}
              />
            ) : (
              headerInitials(profileUser)
            )}
          </button>
        </div>
      </header>

      {/* Carte centrale 3B (1:1173) */}
      <div
        className="bg-white border-[1.5px] border-[#dbf0dd] rounded-[24px] p-8 sm:p-14 shadow-xs flex flex-col items-center text-center my-6"
        data-node-id="1:1173"
      >
        {/* Pastille en attente (1:1174) */}
        <div
          className="size-24 rounded-full bg-[#fbe7bf] flex items-center justify-center mb-6 shadow-xs"
          data-node-id="1:1174"
        >
          <Clock className="size-12 text-[#b07d1a]" strokeWidth={2.2} />
        </div>

        {/* Titre (1:1176) */}
        <h2 className="text-2xl sm:text-[32px] font-semibold text-[#0b2c25] leading-tight mb-3" data-node-id="1:1176">
          Votre compte est en cours de vérification
        </h2>

        {/* Sous-titre explicatif (1:1177) */}
        <p className="text-sm sm:text-base text-[#0b2c25]/75 max-w-2xl leading-relaxed mb-12" data-node-id="1:1177">
          Vous pourrez publier des offres dès que l’équipe FORSA aura validé vos documents. Délai habituel : 48 h. Vous serez prévenu par e-mail.
        </p>

        {/* Roadmap 3 étapes Figma (1:1191) */}
        <div className="w-full max-w-xl flex items-center justify-between relative mb-12 px-6" data-node-id="1:1191">
          {/* Ligne 1-2 */}
          <div className="absolute left-[22%] right-[50%] top-6 h-0.5 bg-[#17664e]" />
          {/* Ligne 2-3 */}
          <div className="absolute left-[50%] right-[22%] top-6 h-0.5 bg-[#0b2c25]/15" />

          {/* Étape 1 : Documents soumis */}
          <div className="flex flex-col items-center gap-2.5 relative z-10" data-node-id="1:1192">
            <div className="size-12 rounded-full bg-[#17664e] text-white flex items-center justify-center shadow-xs">
              <Check className="size-6 text-white" strokeWidth={3} />
            </div>
            <span className="text-xs font-semibold text-[#0b2c25]">Documents soumis</span>
          </div>

          {/* Étape 2 : Vérification en cours */}
          <div className="flex flex-col items-center gap-2.5 relative z-10" data-node-id="1:1197">
            <div className="size-12 rounded-full bg-[#fbe7bf] border-2 border-[#17664e] text-[#17664e] flex items-center justify-center shadow-xs">
              <Clock className="size-6 text-[#17664e]" strokeWidth={2.5} />
            </div>
            <span className="text-xs font-semibold text-[#17664e]">Vérification en cours</span>
          </div>

          {/* Étape 3 : Compte activé */}
          <div className="flex flex-col items-center gap-2.5 relative z-10" data-node-id="1:1202">
            <div className="size-12 rounded-full bg-[#fffaf0] border border-[#0b2c25]/20 text-[#0b2c25]/40 font-semibold text-lg flex items-center justify-center">
              3
            </div>
            <span className="text-xs font-medium text-[#0b2c25]/50">Compte activé</span>
          </div>
        </div>

        {/* Boutons d'action (1:1186) */}
        <div className="flex flex-wrap gap-4 justify-center items-center mt-2" data-node-id="1:1186">
          <Link
            to="/merchant/documents"
            className="h-[53px] px-7 bg-white border-[1.5px] border-[#0b2c25] hover:bg-stone-50 text-[#0b2c25] font-medium text-[16px] rounded-[14px] flex items-center justify-center transition-all cursor-pointer shadow-xs active:scale-95"
            data-node-id="1:1187"
          >
            Voir mes documents
          </Link>

          <Link
            to="/merchant/dashboard"
            className="h-[50px] px-7 bg-[#0b2c25] hover:bg-[#12443a] text-white font-medium text-[16px] rounded-[14px] flex items-center justify-center transition-all shadow-xs active:scale-95"
            data-node-id="1:1189"
          >
            Retour au tableau de bord
          </Link>
        </div>
      </div>
    </div>
  );
};
