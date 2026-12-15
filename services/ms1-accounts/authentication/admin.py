from django.contrib import admin

from authentication.models import AuthChallenge, RecoveryAttempt, RecoveryToken, RefreshToken


@admin.register(AuthChallenge)
class AuthChallengeAdmin(admin.ModelAdmin):
    list_display = ("id", "purpose", "status", "phone", "email", "attempts", "expires_at")
    list_filter = ("purpose", "status")


@admin.register(RefreshToken)
class RefreshTokenAdmin(admin.ModelAdmin):
    list_display = ("id", "user", "device", "revoked", "expires_at", "created_at")
    list_filter = ("revoked",)


@admin.register(RecoveryToken)
class RecoveryTokenAdmin(admin.ModelAdmin):
    list_display = ("id", "user", "email", "scope", "used_at", "expires_at")


@admin.register(RecoveryAttempt)
class RecoveryAttemptAdmin(admin.ModelAdmin):
    list_display = ("id", "email_hash", "created_at")
