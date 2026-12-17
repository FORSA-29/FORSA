"""
URL configuration — MS4 Trust (mounted from ``config.urls``).

No trailing slashes required, matching the Node/Express contract
(``APPEND_SLASH = False``).
"""

from __future__ import annotations

from django.urls import re_path

from trust import admin_views, views

urlpatterns = [
    # Reviews (GET public list + POST create share one route)
    re_path(r"^api/reviews/?$", views.reviews_collection, name="reviews-collection"),
    re_path(r"^api/reviews/mine/?$", views.get_my_reviews, name="my-reviews"),
    re_path(r"^api/reviews/merchant/mine/?$", views.get_my_shop_reviews, name="merchant-my-reviews"),
    re_path(r"^api/reviews/eligibility/?$", views.check_eligibility, name="review-eligibility"),
    # Reports
    re_path(r"^api/reports/?$", views.create_report, name="create-report"),
    re_path(r"^api/reports/mine/?$", views.get_my_reports, name="my-reports"),
    re_path(r"^api/reports/evidence/(?P<filename>[^/]+)/?$", views.get_evidence_file, name="report-evidence"),
    # Admin
    re_path(r"^api/admin/dashboard/?$", admin_views.get_dashboard, name="admin-dashboard"),
    re_path(r"^api/admin/logs/?$", admin_views.list_logs, name="admin-logs"),
    re_path(r"^api/admin/merchants/?$", admin_views.list_merchants, name="admin-merchants"),
    re_path(
        r"^api/admin/merchants/(?P<shop_id>[^/]+)/documents/(?P<filename>[^/]+)/?$",
        admin_views.download_merchant_document,
        name="admin-merchant-document-file",
    ),
    re_path(
        r"^api/admin/merchants/(?P<shop_id>[^/]+)/documents/?$",
        admin_views.get_merchant_documents,
        name="admin-merchant-documents",
    ),
    re_path(
        r"^api/admin/merchants/(?P<shop_id>[^/]+)/approve/?$",
        admin_views.approve_merchant,
        name="admin-merchant-approve",
    ),
    re_path(
        r"^api/admin/merchants/(?P<shop_id>[^/]+)/reject/?$",
        admin_views.reject_merchant,
        name="admin-merchant-reject",
    ),
    re_path(r"^api/admin/merchants/(?P<shop_id>[^/]+)/?$", admin_views.get_merchant_details, name="admin-merchant-detail"),
    re_path(r"^api/admin/offers/?$", admin_views.list_offers_for_moderation, name="admin-offers"),
    re_path(r"^api/admin/offers/(?P<offer_id>[^/]+)/moderate/?$", admin_views.moderate_offer, name="admin-offer-moderate"),
    re_path(r"^api/admin/users/?$", admin_views.list_users, name="admin-users"),
    re_path(r"^api/admin/accounts/(?P<target_id>[^/]+)/suspend/?$", admin_views.suspend_account, name="admin-account-suspend"),
    re_path(r"^api/admin/accounts/(?P<target_id>[^/]+)/reactivate/?$", admin_views.reactivate_account, name="admin-account-reactivate"),
    re_path(r"^api/admin/reports/?$", admin_views.list_reports, name="admin-reports"),
    re_path(r"^api/admin/reports/(?P<report_id>[^/]+)/resolve/?$", admin_views.resolve_report, name="admin-report-resolve"),
    re_path(r"^api/admin/reviews/?$", admin_views.list_reviews, name="admin-reviews"),
    re_path(r"^api/admin/reviews/(?P<review_id>[^/]+)/?$", admin_views.delete_review, name="admin-review-delete"),
    re_path(r"^api/admin/date-checks/?$", admin_views.list_date_checks, name="admin-date-checks"),
    re_path(r"^api/admin/date-checks/(?P<check_id>[^/]+)/decide/?$", admin_views.decide_date_check, name="admin-date-check-decide"),
    # Internal service-to-service (MS2 -> MS4)
    re_path(r"^internal/ocr/verify/?$", views.internal_verify_offer_date, name="internal-ocr-verify"),
]
