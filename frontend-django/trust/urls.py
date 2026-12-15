from django.urls import path

from . import views

app_name = 'trust'

urlpatterns = [
    path('', views.home, name='home'),
    path('trust/', views.index, name='index'),
    path('trust/shops/', views.shop_lookup, name='shop_lookup'),
    path('trust/shops/<str:shop_id>/reviews/', views.shop_reviews, name='shop_reviews'),
    path(
        'trust/shops/<str:shop_id>/eligibility/',
        views.shop_eligibility,
        name='shop_eligibility',
    ),
    path('trust/activity/', views.my_activity, name='my_activity'),
    path('merchant/reviews/', views.merchant_reviews, name='merchant_reviews'),
    # Admin Trust & Moderation Console (Step 5)
    path('admin/dashboard/', views.admin_dashboard, name='admin_dashboard'),
    path('admin/merchants/', views.admin_merchants, name='admin_merchants'),
    path(
        'admin/merchants/<str:shop_id>/',
        views.admin_merchant_detail,
        name='admin_merchant_detail',
    ),
    path(
        'admin/merchants/<str:shop_id>/documents/<str:filename>/',
        views.admin_merchant_document,
        name='admin_merchant_document',
    ),
    path(
        'admin/merchants/<str:shop_id>/approve/',
        views.admin_merchant_approve,
        name='admin_merchant_approve',
    ),
    path(
        'admin/merchants/<str:shop_id>/reject/',
        views.admin_merchant_reject,
        name='admin_merchant_reject',
    ),
    path('admin/offers/', views.admin_offers, name='admin_offers'),
    path(
        'admin/offers/<str:offer_id>/moderate/',
        views.admin_offer_moderate,
        name='admin_offer_moderate',
    ),
    path('admin/date-checks/', views.admin_date_checks, name='admin_date_checks'),
    path(
        'admin/date-checks/<str:check_id>/decide/',
        views.admin_date_check_decide,
        name='admin_date_check_decide',
    ),
    path('admin/reports/', views.admin_reports, name='admin_reports'),
    path(
        'admin/reports/evidence/<str:filename>/',
        views.admin_report_evidence,
        name='admin_report_evidence',
    ),
    path(
        'admin/reports/<str:report_id>/resolve/',
        views.admin_report_resolve,
        name='admin_report_resolve',
    ),
    path('admin/reviews/', views.admin_reviews, name='admin_reviews'),
    path(
        'admin/reviews/<str:review_id>/delete/',
        views.admin_review_delete,
        name='admin_review_delete',
    ),
    path('admin/users/', views.admin_users, name='admin_users'),
    path(
        'admin/accounts/<str:target_id>/suspend/',
        views.admin_account_suspend,
        name='admin_account_suspend',
    ),
    path(
        'admin/accounts/<str:target_id>/reactivate/',
        views.admin_account_reactivate,
        name='admin_account_reactivate',
    ),
    path('admin/logs/', views.admin_logs, name='admin_logs'),
]
