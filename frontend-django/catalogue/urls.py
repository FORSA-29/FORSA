from django.urls import path

from . import views

app_name = 'catalogue'

urlpatterns = [
    path('', views.home, name='home'),
    path('offers/', views.offer_list, name='offer_list'),
    path('offers/<offer_id>/', views.offer_detail, name='offer_detail'),
    path('merchant/dashboard/', views.merchant_dashboard, name='merchant_dashboard'),
]
