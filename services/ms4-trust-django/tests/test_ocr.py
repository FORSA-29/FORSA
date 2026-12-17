"""Pure-function OCR tests (Node ``ocr.service.ts`` parity)."""

from __future__ import annotations

from datetime import datetime, timezone
from unittest.mock import patch

from django.test import TestCase, SimpleTestCase

from trust.ocr import (
    date_word_confidence,
    evaluate_expiry_date,
    extract_date_from_text,
    normalize_typed_date,
    verify_offer_date_image,
)


class ExtractDateTests(SimpleTestCase):
    def test_best_before_wins_over_production_stamp(self):
        # Real can-label example: production 05/06/25 must NOT be picked.
        self.assertEqual(
            extract_date_from_text("P:05/06/25 BB:04/09/26"), "2026-09-04"
        )

    def test_bbf_label(self):
        self.assertEqual(extract_date_from_text("BBF 17/03/2026"), "2026-03-17")

    def test_production_only_yields_none(self):
        self.assertIsNone(extract_date_from_text("PROD 05/06/2025 LOT 12"))

    def test_unlabeled_date_fallback(self):
        self.assertEqual(extract_date_from_text("04/09/2026"), "2026-09-04")

    def test_month_year_patterns_from_node_suite(self):
        self.assertEqual(extract_date_from_text("DLC 05/2027"), "2027-05-31")
        self.assertEqual(extract_date_from_text("BB 09/26"), "2026-09-30")

    def test_french_month_name_and_arabic_label(self):
        self.assertEqual(
            extract_date_from_text("À consommer jusqu au 14 nov 2026"), "2026-11-14"
        )
        self.assertEqual(
            extract_date_from_text("تاريخ انتهاء الصلاحية: 04/09/2026"), "2026-09-04"
        )

    def test_compact_dmy_with_lost_first_separator(self):
        # Bottle stamp read by OCR as "1703/2026" (JJMM/AAAA, dot-matrix): the
        # first separator between day and month was lost.
        self.assertEqual(extract_date_from_text("1703/2026"), "2026-03-17")
        self.assertEqual(extract_date_from_text("BBF 1703-2026"), "2026-03-17")

    def test_spaced_separator_in_full_date(self):
        # Can stamp read as "BB: 04/09- 26": the spaced DMY must win over the
        # partial MM/AA match that would wrongly yield 2009-04-30.
        self.assertEqual(extract_date_from_text("BB: 04/09- 26"), "2026-09-04")
        self.assertEqual(
            extract_date_from_text("P:05/06/25 BB: 04/09- 26"), "2026-09-04"
        )

    def test_degree_sign_as_separator(self):
        # Dot-matrix slash misread as "°": "09°26" is the MM/AA expiry stamp.
        self.assertEqual(extract_date_from_text("BB 09°26"), "2026-09-30")
        self.assertEqual(extract_date_from_text("4 /09°26"), "2026-09-04")

    def test_fragmented_date_word_confidence(self):
        # Date split across OCR words with the separator kept on the fragment:
        # "04/09-" + "26" must still yield the words' average confidence.
        words = [
            {"text": "BB:", "confidence": 0.9},
            {"text": "04/09-", "confidence": 0.5},
            {"text": "26", "confidence": 0.7},
        ]
        self.assertAlmostEqual(date_word_confidence(words, "2026-09-04"), 0.6)

    def test_invalid_calendar_date_ignored(self):
        # Node parity: an impossible day/monthish DMY is rejected by every
        # pattern (DMY invalid, M/YYYY month 13 invalid) -> no date.
        self.assertIsNone(extract_date_from_text("32/13/2026"))


class EvaluateExpiryTests(SimpleTestCase):
    TODAY = datetime(2026, 12, 14, 10, 0, tzinfo=timezone.utc)

    def test_match(self):
        outcome = evaluate_expiry_date(
            typed_date="2027-03-01",
            extracted_date="2027-03-01",
            confidence=0.95,
            today=self.TODAY,
        )
        self.assertEqual(outcome["result"], "MATCH")
        self.assertEqual(outcome["status"], "AUTO_DECIDED")

    def test_low_confidence_manual_review(self):
        outcome = evaluate_expiry_date(
            typed_date="2027-03-01",
            extracted_date="2027-03-01",
            confidence=0.4,
            today=self.TODAY,
        )
        self.assertEqual(outcome["result"], "UNCERTAIN")
        self.assertEqual(outcome["status"], "MANUAL_REVIEW")

    def test_expired_date(self):
        outcome = evaluate_expiry_date(
            typed_date="2026-01-01",
            extracted_date="2026-01-01",
            confidence=0.9,
            today=self.TODAY,
        )
        self.assertEqual(outcome["result"], "EXPIRED_DATE")

    def test_mismatch(self):
        outcome = evaluate_expiry_date(
            typed_date="2027-03-02",
            extracted_date="2027-03-01",
            confidence=0.9,
            today=self.TODAY,
        )
        self.assertEqual(outcome["result"], "MISMATCH")

    def test_normalize_typed_date(self):
        self.assertEqual(normalize_typed_date("2027-03-01"), "2027-03-01")
        self.assertEqual(normalize_typed_date("01/03/2027"), "2027-03-01")


class VerifyImageFallbackTests(SimpleTestCase):
    def test_missing_photo_goes_to_manual_review(self):
        outcome = verify_offer_date_image(photo_url=None, typed_date="2027-03-01")
        self.assertEqual(outcome["status"], "MANUAL_REVIEW")
        self.assertEqual(outcome["confidence"], 0)

    def test_ocr_failure_falls_back_to_manual_review(self):
        with patch("trust.ocr.fetch_image_buffer", return_value=b"fake-image"), patch(
            "trust.ocr.recognize_date_from_image_buffer",
            side_effect=RuntimeError("tesseract missing"),
        ):
            outcome = verify_offer_date_image(
                photo_url="http://localhost:3002/media/x.jpg",
                typed_date="2027-03-01",
            )
        self.assertEqual(outcome["status"], "MANUAL_REVIEW")
        self.assertIsNone(outcome["extractedDate"])

    def test_ocr_timeout_5s_falls_back_to_manual_review(self):
        with patch("trust.ocr.fetch_image_buffer", return_value=b"fake-image"), patch(
            "trust.ocr._preprocess_variants",
            return_value=[("raw", object(), "11")],
        ), patch(
            "trust.ocr._run_tesseract",
            side_effect=RuntimeError("Tesseract process timeout"),
        ):
            outcome = verify_offer_date_image(
                photo_url="http://localhost:3002/media/x.jpg",
                typed_date="2027-03-01",
                timeout_seconds=5.0,
            )
        self.assertEqual(outcome["status"], "MANUAL_REVIEW")
        self.assertEqual(outcome["result"], "UNCERTAIN")
        self.assertTrue(outcome["timedOut"])
