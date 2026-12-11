"""Test-only URLConf — exercises the foundation without touching production URLs."""

from django.urls import path
from rest_framework.exceptions import PermissionDenied, ValidationError
from rest_framework.views import APIView

from common.api import created, ok
from common.errors import ApiError
from common.errors import handler500 as error_handler500
from common.pagination import StandardResultsSetPagination

# Django resolves handler500 from the active URLConf module.
handler500 = error_handler500


def django_crash(request):
    """Plain Django view that raises — exercises Django's handler500."""
    raise RuntimeError("django boom")


class BoomView(APIView):
    def get(self, request):
        raise ApiError("Offer not found.", code="NOT_FOUND", status=404)


class CrashView(APIView):
    def get(self, request):
        raise RuntimeError("boom")


class ValidationView(APIView):
    def get(self, request):
        raise ValidationError({"price": ["This field is required."]})


class ForbiddenView(APIView):
    def get(self, request):
        raise PermissionDenied()


class EnvelopeView(APIView):
    def get(self, request):
        return ok({"hello": "world"})

    def post(self, request):
        return created({"id": "11111111-1111-1111-1111-111111111111"})


class PaginatedView(APIView):
    pagination_class = StandardResultsSetPagination

    def get(self, request):
        items = [{"n": i} for i in range(10)]
        paginator = self.pagination_class()
        page = paginator.paginate_queryset(items, request, view=self)
        return paginator.get_paginated_response(page)


urlpatterns = [
    path("test/boom", BoomView.as_view()),
    path("test/crash", CrashView.as_view()),
    path("test/django-crash", django_crash),
    path("test/validation", ValidationView.as_view()),
    path("test/forbidden", ForbiddenView.as_view()),
    path("test/envelope", EnvelopeView.as_view()),
    path("test/paginated", PaginatedView.as_view()),
]
