"""Error envelope — unit mapping and HTTP integration."""

from django.test import SimpleTestCase, TestCase, override_settings
from rest_framework.exceptions import (
    AuthenticationFailed,
    MethodNotAllowed,
    NotAuthenticated,
    NotFound,
    ParseError,
    PermissionDenied,
    Throttled,
    UnsupportedMediaType,
    ValidationError,
)

from common.errors import ApiError, api_exception_handler, handler404, handler500


def handle(exc):
    return api_exception_handler(exc, {"view": None, "request": None})


class ExceptionMappingTests(SimpleTestCase):
    def test_api_error_keeps_code_message_status(self):
        response = handle(ApiError("Offer not found.", code="NOT_FOUND", status=404))
        self.assertEqual(response.status_code, 404)
        self.assertEqual(
            response.data,
            {"error": {"code": "NOT_FOUND", "message": "Offer not found."}},
        )

    def test_api_error_includes_details_when_present(self):
        response = handle(
            ApiError("bad", code="BAD_REQUEST", status=400, details={"field": "x"})
        )
        self.assertEqual(response.data["error"]["details"], {"field": "x"})

    def test_validation_error_is_400(self):
        response = handle(ValidationError({"price": ["required"]}))
        self.assertEqual(response.status_code, 400)
        self.assertEqual(response.data["error"]["code"], "BAD_REQUEST")

    def test_parse_error_is_400(self):
        self.assertEqual(handle(ParseError()).status_code, 400)

    def test_unsupported_media_type_is_400(self):
        self.assertEqual(handle(UnsupportedMediaType("text/plain")).status_code, 400)

    def test_not_authenticated_is_401(self):
        response = handle(NotAuthenticated())
        self.assertEqual(response.status_code, 401)
        self.assertEqual(
            response.data,
            {"error": {"code": "UNAUTHORIZED", "message": "Authentication required"}},
        )

    def test_authentication_failed_is_401_invalid_token(self):
        response = handle(AuthenticationFailed())
        self.assertEqual(response.status_code, 401)
        self.assertEqual(response.data["error"]["message"], "Invalid token")

    def test_permission_denied_is_403(self):
        response = handle(PermissionDenied())
        self.assertEqual(response.status_code, 403)
        self.assertEqual(response.data["error"]["code"], "FORBIDDEN")

    def test_drf_not_found_is_404(self):
        response = handle(NotFound())
        self.assertEqual(response.status_code, 404)
        self.assertEqual(response.data["error"]["code"], "NOT_FOUND")

    def test_method_not_allowed_becomes_404_for_express_parity(self):
        response = handle(MethodNotAllowed("GET"))
        self.assertEqual(response.status_code, 404)
        self.assertEqual(
            response.data,
            {"error": {"code": "NOT_FOUND", "message": "Route not found."}},
        )

    def test_throttled_is_429(self):
        response = handle(Throttled(wait=30))
        self.assertEqual(response.status_code, 429)
        self.assertEqual(response.data["error"]["code"], "TOO_MANY_REQUESTS")

    def test_unexpected_exception_is_500_envelope(self):
        response = handle(RuntimeError("boom"))
        self.assertEqual(response.status_code, 500)
        self.assertEqual(
            response.data,
            {
                "error": {
                    "code": "INTERNAL_ERROR",
                    "message": "An unexpected error occurred.",
                }
            },
        )


class DjangoHandlersTests(SimpleTestCase):
    def test_handler404_body(self):
        response = handler404(None)
        self.assertEqual(response.status_code, 404)
        self.assertEqual(
            response.content,
            b'{"error": {"code": "NOT_FOUND", "message": "Route not found."}}',
        )

    def test_handler500_body(self):
        response = handler500(None)
        self.assertEqual(response.status_code, 500)
        self.assertEqual(
            response.content,
            b'{"error": {"code": "INTERNAL_ERROR", "message": "An unexpected error occurred."}}',
        )


class UnmatchedRouteTests(TestCase):
    def test_unknown_route_returns_envelope_not_html(self):
        response = self.client.get("/this/route/does/not/exist")
        self.assertEqual(response.status_code, 404)
        self.assertEqual(
            response.json(),
            {"error": {"code": "NOT_FOUND", "message": "Route not found."}},
        )

    @override_settings(DEBUG=True)
    def test_unknown_route_is_still_json_when_debug_is_on(self):
        """Express returned JSON 404 in dev too; the catch-all guarantees it."""
        response = self.client.get("/this/route/does/not/exist")
        self.assertEqual(response.status_code, 404)
        self.assertEqual(response["Content-Type"], "application/json")

    def test_health_accepts_optional_trailing_slash(self):
        self.assertEqual(self.client.get("/health/").status_code, 200)
        self.assertEqual(self.client.get("/health/live/").status_code, 200)


@override_settings(ROOT_URLCONF="tests.urls_test")
class ErrorViewsIntegrationTests(TestCase):
    def test_django_level_500_uses_envelope(self):
        self.client.raise_request_exception = False
        response = self.client.get("/test/django-crash")
        self.assertEqual(response.status_code, 500)
        self.assertEqual(response["Content-Type"], "application/json")
        self.assertEqual(response.json()["error"]["code"], "INTERNAL_ERROR")
    def test_business_error_envelope(self):
        response = self.client.get("/test/boom")
        self.assertEqual(response.status_code, 404)
        self.assertEqual(response.data["error"]["code"], "NOT_FOUND")

    def test_validation_error_envelope(self):
        response = self.client.get("/test/validation")
        self.assertEqual(response.status_code, 400)
        self.assertEqual(response.data["error"]["code"], "BAD_REQUEST")
        self.assertIn("details", response.data["error"])

    def test_permission_error_envelope(self):
        response = self.client.get("/test/forbidden")
        self.assertEqual(response.status_code, 403)
        self.assertEqual(response.data["error"]["message"], "Access denied")

    def test_unexpected_error_envelope(self):
        response = self.client.get("/test/crash")
        self.assertEqual(response.status_code, 500)
        self.assertEqual(response.data["error"]["code"], "INTERNAL_ERROR")

    def test_envelope_is_wrapped(self):
        response = self.client.get("/test/envelope")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json(), {"data": {"hello": "world"}})

    def test_created_is_201(self):
        response = self.client.post("/test/envelope", data={})
        self.assertEqual(response.status_code, 201)
        self.assertIn("data", response.json())
