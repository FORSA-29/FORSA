from django.contrib import admin

from shops.models import Shop, ShopDocument


@admin.register(Shop)
class ShopAdmin(admin.ModelAdmin):
    list_display = ("name", "user", "category", "verification_status", "phone", "created_at")
    search_fields = ("name", "registry_number", "address")
    list_filter = ("verification_status", "category")


@admin.register(ShopDocument)
class ShopDocumentAdmin(admin.ModelAdmin):
    list_display = ("type", "shop", "original_name", "status", "size", "created_at")
    list_filter = ("type", "status")
