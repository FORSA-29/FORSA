"""Configuration guardrails — the values that must never drift."""

from django.conf import settings
from django.test import SimpleTestCase


class SettingsTests(SimpleTestCase):
    def test_timezone_is_algeria(self):
        self.assertEqual(settings.TIME_ZONE, "Africa/Algiers")
        self.assertTrue(settings.USE_TZ)

    def test_trailing_slash_redirect_is_disabled(self):
        self.assertFalse(settings.APPEND_SLASH)

    def test_error_handler_is_wired(self):
        self.assertEqual(
            settings.REST_FRAMEWORK["EXCEPTION_HANDLER"],
            "common.errors.api_exception_handler",
        )

    def test_json_is_the_only_renderer(self):
        self.assertEqual(
            settings.REST_FRAMEWORK["DEFAULT_RENDERER_CLASSES"],
            ["rest_framework.renderers.JSONRenderer"],
        )

    def test_pagination_is_opt_in(self):
        self.assertIsNone(settings.REST_FRAMEWORK["DEFAULT_PAGINATION_CLASS"])

    def test_database_engine_is_supported(self):
        engine = settings.DATABASES["default"]["ENGINE"]
        self.assertIn(
            engine,
            {
                "django.db.backends.postgresql",
                "django.db.backends.sqlite3",
            },
        )
