"""Routes d'authentification (préfixes /api/auth et /auth)."""
from django.urls import path

from authentication import views
from ops.views import JwksView, PublicKeyView

urlpatterns = [
    # Authentification E-mail & Mot de passe
    path("login", views.LoginView.as_view(), name="login"),
    # Administration : login + profil réservés au rôle ADMIN (profil délégué à /users/me)
    path("admin/login", views.AdminLoginView.as_view(), name="admin-login"),
    path("admin/me", views.AdminMeView.as_view(), name="admin-me"),
    path("register", views.RegisterView.as_view(), name="register"),
    # Télégramme : démarrage, statut, vérification OTP
    path("telegram/start", views.TelegramStartView.as_view(), name="telegram-start"),
    path(
        "telegram/challenges/<str:challenge_id>",
        views.TelegramChallengeStatusView.as_view(),
        name="telegram-challenge-status",
    ),
    path("telegram/verify", views.TelegramVerifyView.as_view(), name="telegram-verify"),
    # Session & refresh
    path("refresh", views.RefreshView.as_view(), name="refresh"),
    path("logout", views.LogoutView.as_view(), name="logout"),
    path("sessions", views.SessionsView.as_view(), name="sessions"),
    path("sessions/<str:session_id>", views.RevokeSessionView.as_view(), name="session-revoke"),
    # Mode client / commerçant
    path("switch-mode", views.SwitchModeView.as_view(), name="switch-mode"),
    # Vérification e-mail
    path("email/verify", views.EmailVerifyView.as_view(), name="email-verify"),
    path(
        "verify-email/<str:token>",
        views.EmailVerifyTokenView.as_view(),
        name="email-verify-token",
    ),
    path("email/resend", views.EmailResendView.as_view(), name="email-resend"),
    path(
        "resend-verification",
        views.EmailResendPublicView.as_view(),
        name="email-resend-public",
    ),
    # Récupération de compte
    path("recovery/start", views.RecoveryStartView.as_view(), name="recovery-start"),
    path("recovery/verify", views.RecoveryVerifyView.as_view(), name="recovery-verify"),
    # Réinitialisation par LIEN e-mail (page /reset-password?token=...)
    path("password-reset/start", views.PasswordResetStartView.as_view(), name="password-reset-start"),
    path("recover/reset", views.PasswordResetCompleteView.as_view(), name="password-reset-complete"),
    path(
        "password-reset/complete",
        views.PasswordResetCompleteView.as_view(),
        name="password-reset-complete-alias",
    ),
    path(
        "recovery/rebind-phone/start",
        views.RecoveryRebindPhoneView.as_view(),
        name="recovery-rebind-phone",
    ),
    # Clé publique / JWKS
    path("public-key", PublicKeyView.as_view(), name="public-key"),
    path("jwks", JwksView.as_view(), name="jwks"),
    # OAuth social
    path("google", views.GoogleAuthView.as_view(), name="google"),
    path("apple", views.UnsupportedSocialView.as_view(), name="apple"),
]
