import React, { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ForsaLogo } from '../../components/ui/ForsaLogo';
import {
  Stepper,
  Card,
  Banner,
  Button,
  Chip,
  Icon,
} from '../../components/ui';
import {
  getCurrentUser,
  getStoredUser,
  setStoredUser,
  switchUserMode,
  logout,
  getShopVerification,
  ShopInfo,
  ShopVerificationStatus,
} from './services/authService';

export const MerchantStatusPage: React.FC = () => {
  const navigate = useNavigate();
  const [loading, setLoading] = useState(true);
  const [shop, setShop] = useState<ShopInfo | null>(null);
  const [verification, setVerification] = useState<ShopVerificationStatus | null>(null);

  const fetchStatus = useCallback(async () => {
    try {
      const user = await getCurrentUser();
      if (user.status === 'SUSPENDED') {
        navigate('/account/suspended', { replace: true });
        return;
      }

      if (user.shop) {
        setShop(user.shop);
      } else {
        const stored = getStoredUser();
        if (stored?.shop) setShop(stored.shop);
      }

      // Récupérer le statut détaillé de vérification
      try {
        const verifData = await getShopVerification();
        setVerification(verifData);
      } catch {
        // Si l'endpoint n'est pas encore disponible, se baser sur user.shop
      }
    } catch {
      const stored = getStoredUser();
      if (stored?.shop) setShop(stored.shop);
    } finally {
      setLoading(false);
    }
  }, [navigate]);

  useEffect(() => {
    void fetchStatus();
  }, [fetchStatus]);

  const handleLogout = async () => {
    await logout();
    navigate('/login?role=merchant');
  };

  const status =
    verification?.status ||
    shop?.verificationStatus ||
    (shop as any)?.status ||
    'PENDING';

  const rejectReason =
    verification?.rejectReason ||
    (shop as any)?.rejectReason ||
    null;

  // Tant que le dossier est en attente, on interroge MS1 régulièrement :
  // l'admin peut valider à tout moment et le commerçant doit voir la page
  // passer en « Boutique validée » sans devoir recharger manuellement.
  useEffect(() => {
    if (status !== 'PENDING') return;
    const timer = window.setInterval(() => {
      void fetchStatus();
    }, 20_000);
    return () => window.clearInterval(timer);
  }, [status, fetchStatus]);

  const stepperSteps = [
    { title: 'Dossier soumis' },
    { title: 'Vérification en cours' },
    { title: 'Boutique activée' },
  ];

  return (
    <div className="bg-gradient-to-b from-[#dce1d0] from-[10.156%] via-[#f3e7c6] via-[66.797%] to-[#787b72] to-[106.64%] flex flex-col items-center justify-center min-h-screen pb-[54px] sm:pb-[66px] pt-[84px] sm:pt-[96px] px-[16px] sm:px-[64px] relative size-full font-poppins selection:bg-[#17664e] selection:text-white overflow-x-hidden">
      {/* En-tête officiel */}
      <header className="absolute flex h-[32px] items-center justify-between left-[20px] sm:left-[64px] top-[24px] sm:top-[32px] right-[20px] sm:right-[64px] overflow-clip">
        <Link
          to="/"
          className="font-extrabold text-[#0b2c25] text-[20px] sm:text-[24px] tracking-tight hover:opacity-90 transition"
        >
          <ForsaLogo className="text-[20px] sm:text-[24px]" />
        </Link>
        <span className="hidden sm:inline font-medium text-[14px] text-[rgba(11,44,37,0.85)]">
          Espace Commerçant
        </span>
      </header>

      {/* Carte Statut Verre Miroir */}
      <main className="backdrop-blur-[20px] bg-[rgba(255,255,255,0.34)] border-[1.2px] border-[rgba(255,255,255,0.7)] border-solid rounded-[32px] p-[24px] sm:p-[48px] shadow-[0px_16px_40px_0px_rgba(0,0,0,0.1)] flex flex-col gap-[20px] sm:gap-[22px] items-center text-center my-auto max-w-[560px] w-full overflow-hidden">
        {loading ? (
          <div className="py-12 flex flex-col items-center gap-3">
            <div className="size-8 border-3 border-ui-emerald border-t-transparent rounded-full animate-spin" />
            <p className="text-sm text-ui-text-70">Chargement de votre dossier...</p>
          </div>
        ) : (
          <>
            {/* ── ÉTAT 1 : PENDING ── */}
            {status === 'PENDING' && (
              <div className="w-full flex flex-col items-center gap-6">
                <div className="size-20 rounded-full bg-ui-mint flex items-center justify-center text-ui-emerald">
                  <Icon name="clock" size={36} />
                </div>

                <div className="space-y-2">
                  <Chip variant="warn">Vérification en cours</Chip>
                  <h1 className="text-[19px] font-bold leading-tight tracking-tight sm:text-[30px] text-ui-ink">
                    Votre dossier est entre nos mains !
                  </h1>
                  <p className="text-sm text-ui-text-70 max-w-md mx-auto leading-relaxed">
                    Notre équipe vérifie vos pièces justificatives sous{' '}
                    <strong className="text-ui-ink font-semibold">24h à 48h ouvrées</strong>.
                    Vous recevrez une notification dès validation.
                  </p>
                </div>

                {/* Stepper de progression R0b */}
                <div className="w-full pt-2 pb-1">
                  <Stepper steps={stepperSteps} current={1} />
                </div>

                {/* Récapitulatif commerce */}
                <div className="w-full bg-stone-50 border border-ui-field-border rounded-ui-ctl p-4 text-left space-y-2">
                  <div className="flex justify-between items-center text-xs text-ui-text-70">
                    <span>Commerce déclaré</span>
                    <span className="font-semibold text-ui-ink">
                      {shop?.name || 'Mon commerce'}
                    </span>
                  </div>
                  <div className="flex justify-between items-center text-xs text-ui-text-70">
                    <span>Accès au tableau de bord</span>
                    <span className="font-medium text-amber-800">
                      En attente d'approbation
                    </span>
                  </div>
                </div>

                <div className="flex flex-col gap-3 w-full">
                  <Button
                    variant="primary"
                    onClick={async () => {
                      localStorage.setItem('forsa_active_mode', 'customer');
                      const stored = getStoredUser();
                      if (stored) {
                        setStoredUser({ ...stored, activeMode: 'customer' });
                      }
                      await switchUserMode('CUSTOMER').catch(() => {});
                      navigate('/home');
                    }}
                  >
                    Explorer en tant que client
                  </Button>

                  <Link
                    to="/merchant/documents"
                    className="text-xs font-semibold text-ui-emerald hover:underline py-1"
                  >
                    Consulter les pièces justificatives transmises
                  </Link>

                  <button
                    type="button"
                    onClick={handleLogout}
                    className="text-xs text-ui-text-70 hover:text-ui-ink hover:underline transition pt-1"
                  >
                    Se déconnecter
                  </button>
                </div>
              </div>
            )}

            {/* ── ÉTAT 2 : APPROVED ── */}
            {status === 'APPROVED' && (
              <div className="w-full flex flex-col items-center gap-6">
                <div className="size-20 rounded-full bg-ui-mint flex items-center justify-center text-ui-emerald">
                  <Icon name="check-success" size={36} />
                </div>

                <div className="space-y-2">
                  <Chip variant="success">Boutique validée</Chip>
                  <h1 className="text-[19px] font-bold leading-tight tracking-tight sm:text-[30px] text-ui-ink">
                    Félicitations !
                  </h1>
                  <p className="text-sm text-ui-text-70 max-w-md mx-auto leading-relaxed">
                    Votre dossier a été validé avec succès. Vous pouvez dès maintenant publier
                    vos premières offres anti-gaspillage.
                  </p>
                </div>

                <div className="flex flex-col gap-3 w-full pt-2">
                  <Button
                    variant="primary"
                    onClick={() => navigate('/merchant/dashboard')}
                  >
                    Accéder à mon tableau de bord &rarr;
                  </Button>

                  <Link
                    to="/merchant/documents"
                    className="text-xs font-semibold text-ui-emerald hover:underline"
                  >
                    Voir mes documents validés
                  </Link>
                </div>
              </div>
            )}

            {/* ── ÉTAT 3 : REJECTED ── */}
            {status === 'REJECTED' && (
              <div className="w-full flex flex-col items-center gap-6">
                <div className="size-20 rounded-full bg-ui-error-bg flex items-center justify-center text-ui-error">
                  <Icon name="alert-circle" size={36} />
                </div>

                <div className="space-y-2">
                  <Chip variant="error">Dossier non validé</Chip>
                  <h1 className="text-[19px] font-bold leading-tight tracking-tight sm:text-[30px] text-ui-ink">
                    Votre dossier nécessite une correction
                  </h1>
                  <p className="text-sm text-ui-text-70 max-w-md mx-auto leading-relaxed">
                    Certaines pièces transmises ne sont pas conformes ou sont illisibles.
                    Veuillez mettre à jour vos documents pour finaliser votre inscription.
                  </p>
                </div>

                {/* Motif de rejet réel depuis l'API */}
                <div className="w-full text-left">
                  <Banner
                    variant="error"
                    title="Motif du rejet"
                    description={
                      rejectReason ||
                      'Certaines pièces transmises ne sont pas conformes ou illisibles. Veuillez vérifier vos documents et les soumettre à nouveau.'
                    }
                  />
                </div>

                <div className="flex flex-col gap-3 w-full">
                  {/* Correction bug : le lien pointe vers /merchant/documents/resubmit */}
                  <Button
                    variant="primary"
                    onClick={() => navigate('/merchant/documents/resubmit')}
                  >
                    Mettre à jour mes documents
                  </Button>

                  <Link
                    to="/merchant/documents"
                    className="text-xs font-semibold text-ui-emerald hover:underline"
                  >
                    Consulter le détail de mes pièces transmises
                  </Link>

                  <a
                    href="mailto:support@forsa-dz.com"
                    className="text-xs text-ui-text-70 hover:underline pt-1"
                  >
                    Contacter le support FORSA
                  </a>

                  <button
                    type="button"
                    onClick={handleLogout}
                    className="text-xs text-ui-text-70 hover:text-ui-ink hover:underline pt-1"
                  >
                    Se déconnecter
                  </button>
                </div>
              </div>
            )}

            {/* ── ÉTAT 4 : SUSPENDED ── */}
            {status === 'SUSPENDED' && (
              <div className="w-full flex flex-col items-center gap-6">
                <div className="size-20 rounded-full bg-ui-error-bg flex items-center justify-center text-ui-error">
                  <Icon name="alert-warn" size={36} />
                </div>

                <div className="space-y-2">
                  <Chip variant="error">Activité suspendue</Chip>
                  <h1 className="text-[19px] font-bold leading-tight tracking-tight sm:text-[30px] text-ui-ink">
                    Boutique suspendue temporairement
                  </h1>
                  <p className="text-sm text-ui-text-70 max-w-md mx-auto leading-relaxed">
                    L'accès à votre espace commerçant a été suspendu par l'administration.
                    Veuillez contacter notre assistance pour régulariser votre situation.
                  </p>
                </div>

                <div className="w-full text-left">
                  <Banner
                    variant="warn"
                    title="Régularisation requise"
                    description="Vos offres ont été masquées temporairement. Contactez notre équipe pour réactiver votre boutique."
                  />
                </div>

                <div className="flex flex-col gap-3 w-full pt-2">
                  <a
                    href="mailto:support@forsa-dz.com?subject=Recours boutique suspendue"
                    className="w-full"
                  >
                    <Button variant="primary" fullWidth>
                      Contacter l'assistance FORSA
                    </Button>
                  </a>

                  <button
                    type="button"
                    onClick={handleLogout}
                    className="text-xs text-ui-text-70 hover:text-ui-ink hover:underline pt-1"
                  >
                    Se déconnecter
                  </button>
                </div>
              </div>
            )}
          </>
        )}
      </main>

      <div className="relative z-10 w-full max-w-4xl h-8" />
    </div>
  );
};
