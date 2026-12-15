from django.contrib import admin

from accounts.models import AuditLog, SocialAccount, User, UserPreferences


@admin.register(User)
class UserAdmin(admin.ModelAdmin):
    list_display = ("id", "email", "phone_e164", "full_name", "active_mode", "status", "created_at")
    search_fields = ("email", "phone_e164", "full_name")
    list_filter = ("status", "active_mode")
    readonly_fields = ("id", "created_at", "updated_at")


@admin.register(UserPreferences)
class UserPreferencesAdmin(admin.ModelAdmin):
    list_display = ("user", "preferred_location", "search_radius_km", "push_enabled", "telegram_notifications")


@admin.register(AuditLog)
class AuditLogAdmin(admin.ModelAdmin):
    list_display = ("action", "user", "ip_address", "created_at")
    search_fields = ("action",)
    list_filter = ("action",)


@admin.register(SocialAccount)
class SocialAccountAdmin(admin.ModelAdmin):
    list_display = ("provider", "provider_user_id", "user", "created_at")
