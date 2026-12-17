"""Routes profil utilisateur (préfixes /api/users et /users)."""
from django.urls import path

from accounts import views

urlpatterns = [
    path("me", views.MeView.as_view(), name="me"),
    path("me/deactivate", views.DeactivateAccountView.as_view(), name="me-deactivate"),
    path("me/password", views.PasswordUpdateView.as_view(), name="me-password"),
    path("me/email/change", views.EmailChangeView.as_view(), name="me-email-change"),
    path("me/switch-mode", views.SwitchModeAliasView.as_view(), name="me-switch-mode"),
    path("me/phone/add", views.PhoneAddStartView.as_view(), name="phone-add-start"),
    path("me/phone/change/start", views.PhoneChangeStartView.as_view(), name="phone-change-start"),
    path("me/phone/change/verify", views.PhoneChangeVerifyView.as_view(), name="phone-change-verify"),
    path("avatars/<str:filename>", views.AvatarServeView.as_view(), name="avatar-serve"),
    path("me/avatar", views.AvatarUploadView.as_view(), name="avatar"),
    path("me/photo", views.AvatarUploadView.as_view(), name="photo"),
    path("me/social", views.SocialListView.as_view(), name="social-list"),
    path("me/social/google", views.SocialLinkGoogleView.as_view(), name="social-link-google"),
    path("me/social/<str:provider>", views.SocialUnlinkView.as_view(), name="social-unlink"),
]
