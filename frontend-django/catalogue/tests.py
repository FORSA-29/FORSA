"""Focused tests for the MS2 public catalogue service layer.

All HTTP is mocked: MS2, Docker and PostgreSQL are not required.
"""

from __future__ import annotations

import dataclasses
from datetime import date, datetime, timedelta, timezone
from decimal import Decimal
from unittest.mock import patch

from django.test import SimpleTestCase, TestCase, override_settings
from django.urls import resolve, reverse

from catalogue.formatters import (
    EMPTY_VALUE,
    UNKNOWN_STATUS_LABEL,
    format_date,
    format_datetime,
    format_discount,
    format_price,
    format_status,
)
from catalogue.forms import OfferFilterForm
from catalogue.services import (
    Offer,
    fetch_categories,
    fetch_offer,
    fetch_offers,
)
from core.api_client import ApiClientError


def offer_json(**overrides):
    """A complete, realistic public offer payload (with internal fields)."""
    payload = {
        'id': 'offer-demo-00000000-0000-0000-0000-000000000001',
        'merchantId': 'merchant-internal-secret',
        'shopId': 'shop-internal-id',
        'categoryId': 'category-internal-id',
        'name': 'Panier de croissants du soir',
        'description': 'Assortiment de viennoiseries invendues de la journée.',
        'originalPrice': 650,
        'discountedPrice': 250,
        'discountPercent': 62,
        'quantityAvailable': 5,
        'quantityInitial': 5,
        'expiresAt': '2026-12-20T18:30:00.000Z',
        'productExpiryDate': '2026-12-19T00:00:00.000Z',
        'status': 'ACTIVE',
        'datePhotoUrl': 'http://localhost:3002/media/date-photo.jpg',
        'rejectionReason': 'internal moderation note',
        'createdAt': '2026-12-01T10:00:00.000Z',
        'updatedAt': '2026-12-01T10:00:00.000Z',
        'publishedAt': '2026-12-01T10:00:00.000Z',
        'photos': [],
        'category': {
            'id': 'category-id',
            'slug': 'bakeries',
            'nameFr': 'Boulangeries',
            'nameAr': 'مخابز',
            'icon': '🥖',
        },
        'shop': {
            'id': 'shop-id',
            'name': 'Boulangerie Al Baraka',
            'address': '12 Rue Didouche Mourad, Alger',
            'latitude': 36.7372,
            'longitude': 3.0865,
            'averageRating': 4.5,
            'salesCount': 120,
        },
    }
    payload.update(overrides)
    return payload


def pagination_json(**overrides):
    payload = {
        'page': 1,
        'limit': 12,
        'total': 1,
        'totalPages': 1,
        'hasNext': False,
        'hasPrev': False,
    }
    payload.update(overrides)
    return payload


def page_json(*offers, **pagination):
    return {'data': list(offers), 'pagination': pagination_json(**pagination)}


class CatalogueServiceTestCase(SimpleTestCase):
    def setUp(self):
        patcher = patch('catalogue.services.api_request')
        self.api = patcher.start()
        self.addCleanup(patcher.stop)

    def params(self):
        return self.api.call_args.kwargs.get('params')


# ─── Categories ───────────────────────────────────────────────────────────────


class FetchCategoriesTests(CatalogueServiceTestCase):
    def test_calls_public_endpoint_without_a_request(self):
        self.api.return_value = {
            'data': [
                {
                    'id': 'cat-1',
                    'slug': 'bakeries',
                    'nameFr': 'Boulangeries',
                    'nameAr': 'مخابز',
                    'icon': '🥖',
                    'sortOrder': 1,
                }
            ]
        }

        categories = fetch_categories()

        self.api.assert_called_once_with(
            'ms2', 'GET', '/api/categories', request=None
        )
        self.assertEqual(len(categories), 1)
        category = categories[0]
        self.assertEqual(category.slug, 'bakeries')
        self.assertEqual(category.name_fr, 'Boulangeries')
        self.assertEqual(category.name_ar, 'مخابز')
        self.assertEqual(category.icon, '🥖')
        self.assertEqual(category.sort_order, 1)

    def test_missing_and_null_fields_are_defensive(self):
        self.api.return_value = {
            'data': [
                {'id': 'cat-1'},
                {'id': 'cat-2', 'slug': 'x', 'nameFr': None, 'icon': None, 'sortOrder': '3'},
                'not-a-mapping',
            ]
        }

        categories = fetch_categories()

        self.assertEqual(len(categories), 2)
        self.assertEqual(categories[0].slug, '')
        self.assertEqual(categories[0].name_ar, '')
        self.assertEqual(categories[0].icon, '')
        self.assertEqual(categories[0].sort_order, 0)
        self.assertEqual(categories[1].name_fr, '')
        self.assertEqual(categories[1].icon, '')
        self.assertEqual(categories[1].sort_order, 3)

    def test_malformed_envelope_raises_bad_gateway(self):
        for payload in ({}, {'data': None}, {'data': {}}, {'data': 'nope'}, None):
            with self.subTest(payload=payload):
                self.api.return_value = payload
                with self.assertRaises(ApiClientError) as raised:
                    fetch_categories()
                self.assertEqual(raised.exception.code, 'BAD_GATEWAY')
                self.assertEqual(raised.exception.status_code, 502)

    def test_api_error_is_propagated(self):
        error = ApiClientError('Service down.', status_code=503, code='SERVICE_UNAVAILABLE')
        self.api.side_effect = error

        with self.assertRaises(ApiClientError) as raised:
            fetch_categories()

        self.assertIs(raised.exception, error)


# ─── Offers list ──────────────────────────────────────────────────────────────


class FetchOffersParameterTests(CatalogueServiceTestCase):
    def test_defaults_force_limit_and_availability(self):
        self.api.return_value = page_json()

        result = fetch_offers()

        self.api.assert_called_once_with(
            'ms2',
            'GET',
            '/api/offers',
            request=None,
            params={'limit': '12', 'available': 'true'},
        )
        self.assertEqual(result.offers, ())
        self.assertEqual(result.pagination.total, 1)

    def test_all_allowed_filters_are_forwarded(self):
        self.api.return_value = page_json()

        fetch_offers(
            {
                'q': '  croissant  ',
                'category': 'bakeries',
                'minPrice': '10.50',
                'maxPrice': 20.5,
                'minDiscount': '30',
                'sort': 'price',
                'page': '2',
            }
        )

        self.assertEqual(
            self.params(),
            {
                'limit': '12',
                'available': 'true',
                'q': 'croissant',
                'category': 'bakeries',
                'minPrice': '10.50',
                'maxPrice': '20.5',
                'minDiscount': '30',
                'sort': 'price',
                'page': '2',
            },
        )

    def test_blank_filters_are_omitted(self):
        self.api.return_value = page_json()

        fetch_offers(
            {
                'q': '   ',
                'category': '',
                'minPrice': '',
                'maxPrice': None,
                'minDiscount': '',
                'sort': '',
                'page': '',
            }
        )

        self.assertEqual(self.params(), {'limit': '12', 'available': 'true'})

    def test_unexpected_or_forced_parameters_are_rejected(self):
        for filters in (
            {'lat': 36.7},
            {'lng': 3.0},
            {'radius': 10},
            {'shopId': 'shop-1'},
            {'merchantId': 'merchant-1'},
            {'limit': 100},
            {'available': False},
            {'available': 'false'},
            {'pageSize': 10},
        ):
            with self.subTest(filters=filters):
                self.api.reset_mock()
                with self.assertRaises(ValueError):
                    fetch_offers(filters)
                self.api.assert_not_called()

    def test_sorting_whitelist(self):
        for value, expected in (
            ('deadline', 'deadline'),
            ('price', 'price'),
            ('discount', 'discount'),
            ('PRICE', 'price'),
        ):
            with self.subTest(value=value):
                self.api.reset_mock()
                self.api.return_value = page_json()
                fetch_offers({'sort': value})
                self.assertEqual(self.params()['sort'], expected)

        for value in ('distance', 'newest', 'expires_at', 'random'):
            with self.subTest(value=value):
                self.api.reset_mock()
                with self.assertRaises(ValueError):
                    fetch_offers({'sort': value})
                self.api.assert_not_called()

    def test_invalid_values_are_rejected_before_http(self):
        cases = (
            {'page': 0},
            {'page': '-1'},
            {'page': 'abc'},
            {'page': 1.5},
            {'page': True},
            {'minPrice': '-1'},
            {'minPrice': 'abc'},
            {'maxPrice': None, 'minPrice': 'NaN'},
            {'minPrice': 20, 'maxPrice': 10},
            {'minDiscount': 101},
            {'minDiscount': '12.5'},
            {'minDiscount': -1},
            {'category': 'Boulangeries!'},
            {'category': '../etc/passwd'},
            {'q': 123},
            {'sort': 5},
        )
        for filters in cases:
            with self.subTest(filters=filters):
                self.api.reset_mock()
                with self.assertRaises(ValueError):
                    fetch_offers(filters)
                self.api.assert_not_called()

    def test_filters_must_be_a_mapping(self):
        for filters in ('q=x', 42, ['q']):
            with self.subTest(filters=filters):
                self.api.reset_mock()
                with self.assertRaises(ValueError):
                    fetch_offers(filters)
                self.api.assert_not_called()

    def test_very_large_exponent_prices_are_rejected(self):
        cases = (
            {'minPrice': '1e1000000'},
            {'minPrice': '1E+1000000'},
            {'maxPrice': '1e-1000000'},
            {'minPrice': Decimal('1E+1000000')},
            {'maxPrice': Decimal('1E+12')},
            {'minPrice': 1e300},
        )
        for filters in cases:
            with self.subTest(filters=filters):
                self.api.reset_mock()
                with self.assertRaises(ValueError):
                    fetch_offers(filters)
                self.api.assert_not_called()

    def test_excessive_decimal_precision_prices_are_rejected(self):
        cases = (
            {'minPrice': '10.123'},
            {'maxPrice': '0.001'},
            {'minPrice': Decimal('1.2345')},
            {'maxPrice': '999.999'},
        )
        for filters in cases:
            with self.subTest(filters=filters):
                self.api.reset_mock()
                with self.assertRaises(ValueError):
                    fetch_offers(filters)
                self.api.assert_not_called()

    def test_normal_prices_are_still_accepted(self):
        cases = (
            ({'minPrice': '0'}, 'minPrice', '0'),
            ({'minPrice': '10'}, 'minPrice', '10'),
            ({'minPrice': '10.50'}, 'minPrice', '10.50'),
            ({'maxPrice': '999999999.99'}, 'maxPrice', '999999999.99'),
            ({'minPrice': 20}, 'minPrice', '20'),
            ({'maxPrice': Decimal('0.99')}, 'maxPrice', '0.99'),
        )
        for filters, key, expected in cases:
            with self.subTest(filters=filters):
                self.api.reset_mock()
                self.api.return_value = page_json()
                fetch_offers(filters)
                self.assertEqual(self.params()[key], expected)
                self.api.assert_called_once()

    def test_invalid_unicode_page_numbers_are_rejected(self):
        for value in ('²', '٢', '１', '１２', '3²', '\u00b2'):
            with self.subTest(value=value):
                self.api.reset_mock()
                with self.assertRaises(ValueError) as raised:
                    fetch_offers({'page': value})
                self.assertEqual(str(raised.exception), 'Invalid value for page.')
                self.api.assert_not_called()

    def test_ascii_page_numbers_are_still_accepted(self):
        for value, expected in (('12', '12'), (12, '12'), (' 3 ', '3')):
            with self.subTest(value=value):
                self.api.reset_mock()
                self.api.return_value = page_json()
                fetch_offers({'page': value})
                self.assertEqual(self.params()['page'], expected)
                self.api.assert_called_once()

    def test_excessively_long_search_and_category_are_rejected(self):
        cases = (
            {'q': 'a' * 121},
            {'q': 'a' * 5000},
            {'category': 'a' * 81},
            {'category': 'a' * 5000},
        )
        for filters in cases:
            with self.subTest(filters=filters):
                self.api.reset_mock()
                with self.assertRaises(ValueError):
                    fetch_offers(filters)
                self.api.assert_not_called()

    def test_maximum_length_search_and_category_are_accepted(self):
        self.api.return_value = page_json()

        fetch_offers({'q': 'a' * 120, 'category': 'b' * 80})

        self.assertEqual(len(self.params()['q']), 120)
        self.assertEqual(len(self.params()['category']), 80)
        self.api.assert_called_once()


# ─── Offer normalisation ──────────────────────────────────────────────────────


class FetchOffersNormalisationTests(CatalogueServiceTestCase):
    def test_offer_fields_are_normalised(self):
        self.api.return_value = page_json(offer_json())

        offer = fetch_offers().offers[0]

        self.assertIsInstance(offer, Offer)
        self.assertEqual(offer.id, 'offer-demo-00000000-0000-0000-0000-000000000001')
        self.assertEqual(offer.name, 'Panier de croissants du soir')
        self.assertEqual(offer.original_price, Decimal('650'))
        self.assertEqual(offer.discounted_price, Decimal('250'))
        self.assertEqual(offer.discount_percent, 62)
        self.assertEqual(offer.quantity_available, 5)
        self.assertEqual(offer.status, 'ACTIVE')
        self.assertEqual(offer.category.slug, 'bakeries')
        self.assertEqual(offer.category.name_fr, 'Boulangeries')
        self.assertEqual(offer.shop.name, 'Boulangerie Al Baraka')
        self.assertEqual(offer.shop.latitude, 36.7372)
        self.assertEqual(offer.shop.average_rating, 4.5)
        self.assertEqual(offer.shop.sales_count, 120)
        self.assertEqual(offer.expires_at.tzinfo, timezone.utc)
        self.assertEqual(offer.expires_at.year, 2026)

    def test_internal_fields_are_not_exposed(self):
        self.api.return_value = page_json(offer_json())

        offer = fetch_offers().offers[0]
        field_names = {field.name for field in dataclasses.fields(offer)}
        rendered = repr(offer)

        for forbidden in (
            'merchant_id',
            'merchantId',
            'shop_id',
            'shopId',
            'category_id',
            'categoryId',
            'rejection_reason',
            'rejectionReason',
            'date_photo_url',
            'datePhotoUrl',
            'product_expiry_date',
            'productExpiryDate',
            'quantity_initial',
            'quantityInitial',
        ):
            self.assertNotIn(forbidden, field_names)
            self.assertNotIn(forbidden, rendered)

        self.assertNotIn('merchant-internal-secret', rendered)
        self.assertNotIn('shop-internal-id', rendered)
        self.assertNotIn('category-internal-id', rendered)
        self.assertNotIn('internal moderation note', rendered)

        shop_fields = {field.name for field in dataclasses.fields(offer.shop)}
        self.assertNotIn('id', shop_fields)
        category_fields = {field.name for field in dataclasses.fields(offer.category)}
        self.assertNotIn('id', category_fields)

    def test_missing_and_null_fields_use_safe_defaults(self):
        self.api.return_value = page_json({'id': 'offer-minimal'})

        offer = fetch_offers().offers[0]

        self.assertEqual(offer.name, '')
        self.assertEqual(offer.description, '')
        self.assertEqual(offer.original_price, Decimal('0'))
        self.assertEqual(offer.discounted_price, Decimal('0'))
        self.assertEqual(offer.discount_percent, 0)
        self.assertEqual(offer.quantity_available, 0)
        self.assertIsNone(offer.expires_at)
        self.assertEqual(offer.status, '')
        self.assertEqual(offer.photos, ())
        self.assertIsNone(offer.category)
        self.assertIsNone(offer.shop)

    def test_malformed_entries_are_skipped_not_invented(self):
        self.api.return_value = page_json(
            {'name': 'missing id'},
            'not-a-mapping',
            None,
            {'id': '../evil'},
            {'id': 'offer/1'},
            {'id': 'offer-ok', 'name': 'OK'},
        )

        result = fetch_offers()

        self.assertEqual([offer.id for offer in result.offers], ['offer-ok'])

    def test_numeric_values_are_coerced_safely(self):
        self.api.return_value = page_json(
            offer_json(
                originalPrice='12.50',
                discountedPrice=True,
                discountPercent=150,
                quantityAvailable=-3,
                shop={
                    'name': 'Shop',
                    'latitude': '36.75',
                    'longitude': 'NaN',
                    'averageRating': '-1',
                    'salesCount': '12',
                },
            )
        )

        offer = fetch_offers().offers[0]

        self.assertEqual(offer.original_price, Decimal('12.50'))
        self.assertEqual(offer.discounted_price, Decimal('0'))
        self.assertEqual(offer.discount_percent, 100)
        self.assertEqual(offer.quantity_available, 0)
        self.assertEqual(offer.shop.latitude, 36.75)
        self.assertIsNone(offer.shop.longitude)
        self.assertEqual(offer.shop.average_rating, 0.0)
        self.assertEqual(offer.shop.sales_count, 12)

    def test_dates_are_parsed_safely(self):
        cases = (
            ('2026-12-20T18:30:00.000Z', True),
            ('2026-12-20T18:30:00', True),
            ('2026-12-20', None),
            ('not-a-date', None),
            (None, None),
            (1712345678, None),
        )
        for raw, expected in cases:
            with self.subTest(raw=raw):
                self.api.return_value = page_json(offer_json(expiresAt=raw))
                offer = fetch_offers().offers[0]
                if expected is None:
                    self.assertIsNone(offer.expires_at)
                else:
                    self.assertIsInstance(offer.expires_at, datetime)
                    self.assertEqual(offer.expires_at.utcoffset(), timedelta(0))

    def test_invalid_calendar_dates_return_none(self):
        cases = (
            '2026-02-30T10:00:00Z',
            '2026-13-40T10:00:00Z',
            '2026-00-10T10:00:00Z',
            '2026-12-32T10:00:00Z',
            '2026-12-20T25:00:00Z',
            '2026-02-29T00:00:00Z',  # 2026 is not a leap year
            '2026-12-20T18:30:00+25:00',
        )
        for raw in cases:
            with self.subTest(raw=raw):
                self.api.return_value = page_json(offer_json(expiresAt=raw))
                offer = fetch_offers().offers[0]
                self.assertIsNone(offer.expires_at)

    def test_valid_dates_keep_their_values(self):
        self.api.return_value = page_json(
            offer_json(expiresAt='2026-02-28T23:59:58.000Z')
        )

        expires_at = fetch_offers().offers[0].expires_at

        self.assertEqual(expires_at.year, 2026)
        self.assertEqual(expires_at.month, 2)
        self.assertEqual(expires_at.day, 28)
        self.assertEqual(expires_at.hour, 23)
        self.assertEqual(expires_at.minute, 59)
        self.assertEqual(expires_at.second, 58)
        self.assertEqual(expires_at.utcoffset(), timedelta(0))

    def test_photos_are_sorted_and_unsafe_urls_are_dropped(self):
        with override_settings(FORSA_MEDIA_BASE_URL='https://media.test/media'):
            self.api.return_value = page_json(
                offer_json(
                    photos=[
                        {'id': 'p1', 'url': 'javascript:alert(1)', 'sortOrder': 0},
                        {'id': 'p2', 'url': 'data:image/png;base64,AAAA', 'sortOrder': 0},
                        {'id': 'p3', 'url': '//evil.example/x.jpg', 'sortOrder': 0},
                        {'id': 'p4', 'url': 'ftp://example.test/x.jpg', 'sortOrder': 0},
                        {'id': 'p5', 'url': 'https://cdn.test/photo.jpg#frag', 'sortOrder': 1},
                        {'id': 'p6', 'url': '/media/photo.jpg', 'sortOrder': 2},
                        {'id': 'p7', 'url': '/media/../secret', 'sortOrder': 3},
                        {'id': 'p8', 'url': '/media/%2e%2e/secret', 'sortOrder': 4},
                        {'id': 'p9', 'url': '/media/.env', 'sortOrder': 5},
                        {'id': 'p10', 'url': 'http://user:pass@example.test/x.jpg', 'sortOrder': 6},
                        {'id': 'p11', 'url': '', 'sortOrder': 7},
                        {'id': 'p12', 'url': 123, 'sortOrder': 8},
                        {'id': 'p13', 'url': 'http://[::1', 'sortOrder': 9},
                    ]
                )
            )

            photos = fetch_offers().offers[0].photos

        self.assertEqual(
            [photo.url for photo in photos],
            ['https://cdn.test/photo.jpg', 'https://media.test/media/photo.jpg'],
        )
        self.assertEqual([photo.sort_order for photo in photos], [1, 2])


class FetchOffersPaginationTests(CatalogueServiceTestCase):
    def test_pagination_is_mapped(self):
        self.api.return_value = {
            'data': [],
            'pagination': {
                'page': 2,
                'limit': 12,
                'total': 30,
                'totalPages': 3,
                'hasNext': True,
                'hasPrev': True,
            },
        }

        pagination = fetch_offers().pagination

        self.assertEqual(pagination.page, 2)
        self.assertEqual(pagination.limit, 12)
        self.assertEqual(pagination.total, 30)
        self.assertEqual(pagination.total_pages, 3)
        self.assertTrue(pagination.has_next)
        self.assertTrue(pagination.has_prev)

    def test_missing_flags_are_computed_from_page_and_total_pages(self):
        self.api.return_value = {
            'data': [],
            'pagination': {'page': 1, 'limit': 12, 'total': 0, 'totalPages': 0},
        }

        pagination = fetch_offers().pagination

        self.assertFalse(pagination.has_next)
        self.assertFalse(pagination.has_prev)

    def test_missing_pagination_is_a_bad_gateway(self):
        for payload in (
            {'data': []},
            {'data': [], 'pagination': None},
            {'data': [], 'pagination': []},
        ):
            with self.subTest(payload=payload):
                self.api.return_value = payload
                with self.assertRaises(ApiClientError) as raised:
                    fetch_offers()
                self.assertEqual(raised.exception.code, 'BAD_GATEWAY')
                self.assertEqual(raised.exception.status_code, 502)

    def test_api_and_network_errors_are_propagated(self):
        for error in (
            ApiClientError('Boom.', status_code=500, code='INTERNAL_ERROR'),
            ApiClientError('Unreachable.', status_code=503, code='SERVICE_UNAVAILABLE'),
            ApiClientError('Slow.', status_code=504, code='GATEWAY_TIMEOUT'),
        ):
            with self.subTest(error=error.code):
                self.api.side_effect = error
                with self.assertRaises(ApiClientError) as raised:
                    fetch_offers()
                self.assertIs(raised.exception, error)


# ─── Offer detail ─────────────────────────────────────────────────────────────


class FetchOfferTests(CatalogueServiceTestCase):
    def test_calls_public_detail_endpoint_without_a_request(self):
        offer_id = 'offer-demo-00000000-0000-0000-0000-000000000001'
        self.api.return_value = {'data': offer_json(id=offer_id)}

        offer = fetch_offer(offer_id)

        self.api.assert_called_once_with(
            'ms2', 'GET', f'/api/offers/{offer_id}', request=None
        )
        self.assertEqual(offer.id, offer_id)

    def test_uuid_ids_are_accepted(self):
        offer_id = '3f0a2f8e-6d39-4a31-9f8e-2f0f7f8c1b2a'
        self.api.return_value = {'data': offer_json(id=offer_id)}

        self.assertEqual(fetch_offer(offer_id).id, offer_id)

    def test_unsafe_offer_ids_are_rejected_before_http(self):
        for offer_id in (
            None,
            '',
            '   ',
            True,
            '../admin',
            'offer/1',
            'offer 1',
            'offer.1',
            'offer%2F1',
            'x' * 101,
        ):
            with self.subTest(offer_id=offer_id):
                self.api.reset_mock()
                with self.assertRaises(ValueError):
                    fetch_offer(offer_id)
                self.api.assert_not_called()

    def test_not_found_error_is_propagated(self):
        error = ApiClientError('Offer not found.', status_code=404, code='NOT_FOUND')
        self.api.side_effect = error

        with self.assertRaises(ApiClientError) as raised:
            fetch_offer('missing-offer')

        self.assertIs(raised.exception, error)

    def test_malformed_detail_payload_raises_bad_gateway(self):
        for payload in ({}, {'data': None}, {'data': []}, {'data': {}}, {'data': 'x'}):
            with self.subTest(payload=payload):
                self.api.return_value = payload
                with self.assertRaises(ApiClientError) as raised:
                    fetch_offer('offer-minimal')
                self.assertEqual(raised.exception.code, 'BAD_GATEWAY')
                self.assertEqual(raised.exception.status_code, 502)


# ─── Presentation formatters ──────────────────────────────────────────────────


class FormatPriceTests(SimpleTestCase):
    def test_typical_prices(self):
        cases = (
            (Decimal('0'), '0 DA'),
            (0, '0 DA'),
            (Decimal('650'), '650 DA'),
            (650, '650 DA'),
            (Decimal('1250'), '1 250 DA'),
            (Decimal('12.5'), '12,50 DA'),
            (12.5, '12,50 DA'),
            ('1250.00', '1 250 DA'),
            (Decimal('1234567.89'), '1 234 567,89 DA'),
            (Decimal('999999999.99'), '999 999 999,99 DA'),
        )
        for value, expected in cases:
            with self.subTest(value=value):
                self.assertEqual(format_price(value), expected)

    def test_rounding_is_half_up(self):
        cases = (
            (Decimal('12.344'), '12,34 DA'),
            (Decimal('12.345'), '12,35 DA'),
            (Decimal('0.004'), '0 DA'),
            (Decimal('0.005'), '0,01 DA'),
            (Decimal('999.999'), '1 000 DA'),
        )
        for value, expected in cases:
            with self.subTest(value=value):
                self.assertEqual(format_price(value), expected)

    def test_missing_and_invalid_prices_use_placeholder(self):
        values = (
            None,
            '',
            '   ',
            'abc',
            True,
            False,
            float('nan'),
            float('inf'),
            Decimal('NaN'),
            Decimal('Infinity'),
            Decimal('-1'),
            -1,
            [],
            {},
        )
        for value in values:
            with self.subTest(value=value):
                self.assertEqual(format_price(value), EMPTY_VALUE)

    def test_absurd_magnitudes_are_rejected(self):
        values = (Decimal('1E+1000000'), 1e300, Decimal('1000000000000'))
        for value in values:
            with self.subTest(value=value):
                self.assertEqual(format_price(value), EMPTY_VALUE)


class FormatDiscountTests(SimpleTestCase):
    def test_typical_discounts(self):
        cases = (
            (0, '0 %'),
            (62, '62 %'),
            (100, '100 %'),
            (Decimal('30'), '30 %'),
            ('45', '45 %'),
            (Decimal('62.5'), '63 %'),
            (99.9, '100 %'),
        )
        for value, expected in cases:
            with self.subTest(value=value):
                self.assertEqual(format_discount(value), expected)

    def test_out_of_range_and_invalid_discounts_use_placeholder(self):
        values = (
            None,
            '',
            'abc',
            True,
            -1,
            101,
            Decimal('100.5'),
            float('nan'),
            Decimal('Infinity'),
            [],
            {},
        )
        for value in values:
            with self.subTest(value=value):
                self.assertEqual(format_discount(value), EMPTY_VALUE)


class FormatDateTests(SimpleTestCase):
    def test_typical_dates(self):
        cases = (
            (date(2026, 12, 20), '20 décembre 2026'),
            (date(2026, 1, 1), '1 janvier 2026'),
            (date(2026, 12, 31), '31 décembre 2026'),
            (date(2024, 2, 29), '29 février 2024'),
            (datetime(2026, 1, 1, 12, 0, tzinfo=timezone.utc), '1 janvier 2026'),
            ('2026-12-20', '20 décembre 2026'),
            ('2026-12-20T12:00:00Z', '20 décembre 2026'),
        )
        for value, expected in cases:
            with self.subTest(value=value):
                self.assertEqual(format_date(value), expected)

    def test_aware_datetimes_are_shown_in_algeria_time(self):
        self.assertEqual(format_date('2026-12-20T23:30:00Z'), '21 décembre 2026')
        self.assertEqual(
            format_date(datetime(2026, 12, 20, 23, 30, tzinfo=timezone.utc)),
            '21 décembre 2026',
        )
        self.assertEqual(
            format_date(
                datetime(2026, 12, 20, 23, 30, tzinfo=timezone(timedelta(hours=1)))
            ),
            '20 décembre 2026',
        )

    def test_naive_datetimes_are_shown_unchanged(self):
        self.assertEqual(
            format_date(datetime(2026, 12, 20, 23, 30)), '20 décembre 2026'
        )

    def test_missing_and_invalid_dates_use_placeholder(self):
        values = (None, '', '   ', 'not-a-date', 123, True, [], {})
        for value in values:
            with self.subTest(value=value):
                self.assertEqual(format_date(value), EMPTY_VALUE)


class FormatDatetimeTests(SimpleTestCase):
    def test_typical_datetimes(self):
        cases = (
            (
                datetime(2026, 12, 20, 18, 30, tzinfo=timezone.utc),
                '20 décembre 2026 à 19:30',
            ),
            (
                datetime(2026, 12, 20, 18, 30, tzinfo=timezone(timedelta(hours=1))),
                '20 décembre 2026 à 18:30',
            ),
            (datetime(2026, 12, 20, 18, 30), '20 décembre 2026 à 18:30'),
            ('2026-12-20T18:30:00.000Z', '20 décembre 2026 à 19:30'),
            (date(2026, 12, 20), '20 décembre 2026 à 00:00'),
            (
                datetime(2026, 12, 20, 0, 5, tzinfo=timezone.utc),
                '20 décembre 2026 à 01:05',
            ),
        )
        for value, expected in cases:
            with self.subTest(value=value):
                self.assertEqual(format_datetime(value), expected)

    def test_day_boundary_crossing_is_handled(self):
        self.assertEqual(
            format_datetime(datetime(2026, 12, 20, 23, 30, tzinfo=timezone.utc)),
            '21 décembre 2026 à 00:30',
        )

    def test_missing_and_invalid_datetimes_use_placeholder(self):
        values = (None, '', '   ', 'not-a-date', 123, True, [], {})
        for value in values:
            with self.subTest(value=value):
                self.assertEqual(format_datetime(value), EMPTY_VALUE)


class FormatStatusTests(SimpleTestCase):
    def test_known_statuses(self):
        cases = (
            ('ACTIVE', 'Disponible'),
            ('SOLD_OUT', 'Épuisé'),
            ('EXPIRED', 'Expiré'),
            (' active ', 'Disponible'),
            ('sold_out', 'Épuisé'),
            ('Expired', 'Expiré'),
        )
        for value, expected in cases:
            with self.subTest(value=value):
                self.assertEqual(format_status(value), expected)

    def test_unknown_statuses_use_neutral_label(self):
        values = (
            'REJECTED',
            'PENDING_VERIFICATION',
            '',
            '   ',
            'ACTIVE?',
            None,
            123,
            True,
            [],
            {},
        )
        for value in values:
            with self.subTest(value=value):
                self.assertEqual(format_status(value), UNKNOWN_STATUS_LABEL)


class FormatterRobustnessTests(SimpleTestCase):
    def test_formatters_never_raise_on_unexpected_input(self):
        values = (
            None,
            '',
            'abc',
            True,
            False,
            0,
            -1,
            1.5,
            float('nan'),
            float('inf'),
            Decimal('NaN'),
            Decimal('-1'),
            [],
            {},
            object(),
            b'12',
        )
        for value in values:
            for function in (
                format_price,
                format_discount,
                format_date,
                format_datetime,
                format_status,
            ):
                with self.subTest(function=function.__name__, value=repr(value)):
                    result = function(value)
                    self.assertIsInstance(result, str)
                    self.assertTrue(result)

    def test_service_dataclass_values_format_cleanly(self):
        offer = Offer(
            id='offer-1',
            name='Panier de croissants',
            description='',
            original_price=Decimal('650'),
            discounted_price=Decimal('250'),
            discount_percent=62,
            quantity_available=5,
            expires_at=datetime(2026, 12, 20, 18, 30, tzinfo=timezone.utc),
            status='ACTIVE',
            photos=(),
            category=None,
            shop=None,
        )

        self.assertEqual(format_price(offer.original_price), '650 DA')
        self.assertEqual(format_price(offer.discounted_price), '250 DA')
        self.assertEqual(format_discount(offer.discount_percent), '62 %')
        self.assertEqual(format_datetime(offer.expires_at), '20 décembre 2026 à 19:30')
        self.assertEqual(format_status(offer.status), 'Disponible')


# ─── Offer filter form ────────────────────────────────────────────────────────


class OfferFilterFormTests(SimpleTestCase):
    def test_all_fields_are_optional(self):
        form = OfferFilterForm(data={})

        self.assertTrue(form.is_valid(), form.errors)
        self.assertEqual(form.cleaned_data['q'], '')
        self.assertEqual(form.cleaned_data['category'], '')
        self.assertIsNone(form.cleaned_data['minPrice'])
        self.assertIsNone(form.cleaned_data['maxPrice'])
        self.assertIsNone(form.cleaned_data['minDiscount'])
        self.assertEqual(form.cleaned_data['sort'], '')

    def test_valid_submission_is_cleaned(self):
        form = OfferFilterForm(
            data={
                'q': '  croissant  ',
                'category': 'bakeries',
                'minPrice': '10.50',
                'maxPrice': '20.5',
                'minDiscount': '30',
                'sort': 'price',
            }
        )

        self.assertTrue(form.is_valid(), form.errors)
        self.assertEqual(form.cleaned_data['q'], 'croissant')
        self.assertEqual(form.cleaned_data['category'], 'bakeries')
        self.assertEqual(form.cleaned_data['minPrice'], Decimal('10.50'))
        self.assertEqual(form.cleaned_data['maxPrice'], Decimal('20.5'))
        self.assertEqual(form.cleaned_data['minDiscount'], 30)
        self.assertEqual(form.cleaned_data['sort'], 'price')

    def test_only_supported_fields_exist(self):
        self.assertEqual(
            list(OfferFilterForm().fields),
            ['q', 'category', 'minPrice', 'maxPrice', 'minDiscount', 'sort'],
        )

    def test_unsupported_query_parameters_are_ignored(self):
        form = OfferFilterForm(
            data={
                'q': 'pain',
                'page': '3',
                'limit': '100',
                'available': 'false',
                'lat': '36.7',
                'lng': '3.0',
                'radius': '10',
                'distance': '5',
            }
        )

        self.assertTrue(form.is_valid(), form.errors)
        self.assertEqual(
            set(form.cleaned_data),
            {'q', 'category', 'minPrice', 'maxPrice', 'minDiscount', 'sort'},
        )

    def test_sort_choices(self):
        for value in ('', 'deadline', 'price', 'discount'):
            with self.subTest(value=value):
                form = OfferFilterForm(data={'sort': value})
                self.assertTrue(form.is_valid(), form.errors)
                self.assertEqual(form.cleaned_data['sort'], value)

        for value in ('distance', 'newest', 'expires_at', 'PRICE'):
            with self.subTest(value=value):
                form = OfferFilterForm(data={'sort': value})
                self.assertFalse(form.is_valid())
                self.assertIn('Valeur de tri invalide.', form.errors['sort'])

    def test_search_length_boundary(self):
        self.assertTrue(OfferFilterForm(data={'q': 'a' * 120}).is_valid())

        form = OfferFilterForm(data={'q': 'a' * 121})

        self.assertFalse(form.is_valid())
        self.assertIn(
            'La recherche ne peut pas dépasser 120 caractères.',
            form.errors['q'],
        )

    def test_category_rules(self):
        for value in ('bakeries', 'fruits-legumes', 'a', 'a1', 'a' * 80, ' bakeries '):
            with self.subTest(value=value[:20]):
                form = OfferFilterForm(data={'category': value})
                self.assertTrue(form.is_valid(), form.errors)

        for value in ('Boulangeries', 'boulangeries!', 'a--b', 'a-', '../etc'):
            with self.subTest(value=value):
                form = OfferFilterForm(data={'category': value})
                self.assertFalse(form.is_valid())
                self.assertIn(
                    'Catégorie invalide : utilisez un identifiant en minuscules.',
                    form.errors['category'],
                )

        form = OfferFilterForm(data={'category': 'a' * 81})
        self.assertFalse(form.is_valid())
        self.assertIn(
            'La catégorie ne peut pas dépasser 80 caractères.',
            form.errors['category'],
        )

    def test_price_boundaries(self):
        for value in ('0', '0.01', '10', '10.5', '10.50', '999999999.99'):
            with self.subTest(value=value):
                form = OfferFilterForm(data={'minPrice': value})
                self.assertTrue(form.is_valid(), form.errors)
                self.assertEqual(form.cleaned_data['minPrice'], Decimal(value))

        for value in ('-0.01', '-1', '1000000000', '999999999.999'):
            with self.subTest(value=value):
                form = OfferFilterForm(data={'minPrice': value})
                self.assertFalse(form.is_valid())
                self.assertIn('minPrice', form.errors)

    def test_price_validation_messages(self):
        cases = (
            ('-0.01', 'Le prix ne peut pas être négatif.'),
            ('1000000000', 'Le prix ne peut pas dépasser 999 999 999,99 DA.'),
            ('1e3', 'La notation exponentielle n’est pas autorisée.'),
            ('1.5E2', 'La notation exponentielle n’est pas autorisée.'),
            ('abc', 'Saisissez un prix valide.'),
            ('NaN', 'Saisissez un prix valide.'),
            ('Infinity', 'Saisissez un prix valide.'),
            ('10.123', 'Le prix ne peut pas avoir plus de deux décimales.'),
            ('10.500', 'Le prix ne peut pas avoir plus de deux décimales.'),
        )
        for value, message in cases:
            with self.subTest(value=value):
                form = OfferFilterForm(data={'minPrice': value})
                self.assertFalse(form.is_valid())
                self.assertIn(message, form.errors['minPrice'])

    def test_min_price_must_not_exceed_max_price(self):
        form = OfferFilterForm(data={'minPrice': '20', 'maxPrice': '10'})

        self.assertFalse(form.is_valid())
        self.assertIn(
            'Le prix maximum doit être supérieur ou égal au prix minimum.',
            form.errors['maxPrice'],
        )

        for min_price, max_price in (('10', '10'), ('10', '20')):
            with self.subTest(min_price=min_price, max_price=max_price):
                form = OfferFilterForm(
                    data={'minPrice': min_price, 'maxPrice': max_price}
                )
                self.assertTrue(form.is_valid(), form.errors)

    def test_cross_field_validation_is_skipped_when_a_price_is_invalid(self):
        form = OfferFilterForm(data={'minPrice': 'abc', 'maxPrice': '10'})
        self.assertFalse(form.is_valid())
        self.assertNotIn('maxPrice', form.errors)

        form = OfferFilterForm(data={'minPrice': '20', 'maxPrice': 'abc'})
        self.assertFalse(form.is_valid())
        self.assertIn('Saisissez un prix valide.', form.errors['maxPrice'])
        self.assertNotIn(
            'Le prix maximum doit être supérieur ou égal au prix minimum.',
            form.errors['maxPrice'],
        )

    def test_min_discount_boundaries(self):
        for value, expected in (('0', 0), ('100', 100), ('62', 62), ('62.0', 62)):
            with self.subTest(value=value):
                form = OfferFilterForm(data={'minDiscount': value})
                self.assertTrue(form.is_valid(), form.errors)
                self.assertEqual(form.cleaned_data['minDiscount'], expected)

        cases = (
            ('-1', 'La réduction ne peut pas être négative.'),
            ('101', 'La réduction ne peut pas dépasser 100.'),
            ('12.5', 'Saisissez une réduction valide (nombre entier).'),
            ('1e2', 'Saisissez une réduction valide (nombre entier).'),
            ('abc', 'Saisissez une réduction valide (nombre entier).'),
        )
        for value, message in cases:
            with self.subTest(value=value):
                form = OfferFilterForm(data={'minDiscount': value})
                self.assertFalse(form.is_valid())
                self.assertIn(message, form.errors['minDiscount'])


# ─── Public catalogue URLs & views ────────────────────────────────────────────


def _categories_json(*items):
    if not items:
        items = (
            {
                'id': 'cat-1',
                'slug': 'bakeries',
                'nameFr': 'Boulangeries',
                'nameAr': 'مخابز',
                'icon': '🥖',
                'sortOrder': 1,
            },
            {
                'id': 'cat-2',
                'slug': 'restaurants',
                'nameFr': 'Restaurants',
                'nameAr': 'مطاعم',
                'icon': '🍽️',
                'sortOrder': 2,
            },
        )
    return {'data': list(items)}


class PublicCatalogueURLTests(SimpleTestCase):
    def test_offer_list_and_detail_urls_resolve_and_reverse(self):
        self.assertEqual(reverse('catalogue:offer_list'), '/offers/')
        self.assertEqual(
            reverse('catalogue:offer_detail', kwargs={'offer_id': 'offer-1'}),
            '/offers/offer-1/',
        )

        list_match = resolve('/offers/')
        self.assertEqual(list_match.view_name, 'catalogue:offer_list')

        detail_match = resolve('/offers/offer-demo-1/')
        self.assertEqual(detail_match.view_name, 'catalogue:offer_detail')
        self.assertEqual(detail_match.kwargs['offer_id'], 'offer-demo-1')

    def test_existing_catalogue_routes_remain_intact(self):
        self.assertEqual(reverse('catalogue:home'), '/')
        self.assertEqual(
            reverse('catalogue:merchant_dashboard'),
            '/merchant/dashboard/',
        )


class OfferListViewTests(TestCase):
    def setUp(self):
        patcher = patch('catalogue.services.api_request')
        self.api = patcher.start()
        self.addCleanup(patcher.stop)

    def _mock_responses(self, categories=None, offers=None):
        cat_value = _categories_json() if categories is None else categories
        off_value = page_json(offer_json()) if offers is None else offers

        def side_effect(service, method, path, request=None, params=None, **kwargs):
            if path == '/api/categories':
                if isinstance(cat_value, Exception):
                    raise cat_value
                return cat_value
            if path == '/api/offers':
                if isinstance(off_value, Exception):
                    raise off_value
                return off_value
            raise AssertionError(f'Unexpected API path: {path}')

        self.api.side_effect = side_effect

    def _offers_call_kwargs(self):
        for call in self.api.call_args_list:
            if call.args[2] == '/api/offers':
                return call
        self.fail('Expected /api/offers to be called')

    def test_listing_success(self):
        self._mock_responses()

        response = self.client.get('/offers/')

        self.assertEqual(response.status_code, 200)
        self.assertIsInstance(response.context['form'], OfferFilterForm)
        self.assertEqual(len(response.context['categories']), 2)
        self.assertEqual(len(response.context['offers']), 1)
        self.assertEqual(response.context['current_page'], 1)
        self.assertEqual(response.context['pagination'].total, 1)
        self.assertIsNone(response.context['api_error'])

        offers_call = self._offers_call_kwargs()
        self.assertEqual(
            offers_call.kwargs['params'],
            {'limit': '12', 'available': 'true', 'page': '1'},
        )

    def test_valid_filters_are_forwarded_correctly(self):
        self._mock_responses()

        response = self.client.get(
            '/offers/',
            {
                'q': '  croissant  ',
                'category': 'bakeries',
                'minPrice': '100',
                'maxPrice': '500.50',
                'minDiscount': '30',
                'sort': 'price',
                'page': '2',
            },
        )

        self.assertEqual(response.status_code, 200)
        self.assertTrue(response.context['form'].is_valid())
        offers_call = self._offers_call_kwargs()
        self.assertEqual(
            offers_call.kwargs['params'],
            {
                'limit': '12',
                'available': 'true',
                'q': 'croissant',
                'category': 'bakeries',
                'minPrice': '100',
                'maxPrice': '500.50',
                'minDiscount': '30',
                'sort': 'price',
                'page': '2',
            },
        )

    def test_empty_filters_are_omitted(self):
        self._mock_responses()

        response = self.client.get(
            '/offers/',
            {
                'q': '   ',
                'category': '',
                'minPrice': '',
                'maxPrice': '',
                'minDiscount': '',
                'sort': '',
            },
        )

        self.assertEqual(response.status_code, 200)
        offers_call = self._offers_call_kwargs()
        self.assertEqual(
            offers_call.kwargs['params'],
            {'limit': '12', 'available': 'true', 'page': '1'},
        )
        self.assertEqual(response.context['filter_query_string'], '')

    def test_invalid_and_unsupported_filters_are_not_forwarded(self):
        self._mock_responses()

        response = self.client.get(
            '/offers/',
            {
                'q': 'pain',
                'minPrice': 'abc',
                'sort': 'distance',
                'category': 'INVALID!',
                'lat': '36.7',
                'lng': '3.0',
                'radius': '5',
                'limit': '100',
                'available': 'false',
            },
        )

        self.assertEqual(response.status_code, 200)
        self.assertFalse(response.context['form'].is_valid())
        offers_call = self._offers_call_kwargs()
        self.assertEqual(
            offers_call.kwargs['params'],
            {'limit': '12', 'available': 'true', 'q': 'pain', 'page': '1'},
        )

    def test_invalid_price_range_drops_both_bounds(self):
        self._mock_responses()

        response = self.client.get(
            '/offers/',
            {'q': 'pain', 'minPrice': '500', 'maxPrice': '100'},
        )

        self.assertEqual(response.status_code, 200)
        self.assertFalse(response.context['form'].is_valid())
        offers_call = self._offers_call_kwargs()
        self.assertEqual(
            offers_call.kwargs['params'],
            {'limit': '12', 'available': 'true', 'q': 'pain', 'page': '1'},
        )

    def test_pagination_and_invalid_page_fallback(self):
        for raw_page, expected_page in (
            ('2', 2),
            (' 3 ', 3),
            ('0', 1),
            ('-5', 1),
            ('abc', 1),
            ('1.5', 1),
            ('²', 1),
            ('٢', 1),
            ('9' * 20, 1),
        ):
            with self.subTest(raw_page=raw_page):
                self.api.reset_mock()
                self._mock_responses(
                    offers=page_json(
                        offer_json(),
                        page=expected_page,
                        total=36,
                        totalPages=3,
                        hasNext=expected_page < 3,
                        hasPrev=expected_page > 1,
                    )
                )
                response = self.client.get('/offers/', {'page': raw_page})

                self.assertEqual(response.status_code, 200)
                self.assertEqual(response.context['current_page'], expected_page)
                offers_call = self._offers_call_kwargs()
                self.assertEqual(offers_call.kwargs['params']['page'], str(expected_page))

    def test_pagination_urls_preserve_validated_filters_only(self):
        from urllib.parse import parse_qs, urlsplit

        self._mock_responses(
            offers=page_json(
                offer_json(),
                page=2,
                total=36,
                totalPages=3,
                hasNext=True,
                hasPrev=True,
            )
        )

        response = self.client.get(
            '/offers/',
            {
                'q': 'croissant',
                'category': 'bakeries',
                'minDiscount': '30',
                'sort': 'distance',  # invalid: must not appear in pagination links
                'lat': '36.7',       # unsupported: must not appear in pagination links
                'page': '2',
            },
        )

        prev_url = response.context['prev_page_url']
        next_url = response.context['next_page_url']
        self.assertIsNotNone(prev_url)
        self.assertIsNotNone(next_url)

        prev_qs = parse_qs(urlsplit(prev_url).query)
        next_qs = parse_qs(urlsplit(next_url).query)
        self.assertEqual(
            prev_qs,
            {'q': ['croissant'], 'category': ['bakeries'], 'minDiscount': ['30'], 'page': ['1']},
        )
        self.assertEqual(
            next_qs,
            {'q': ['croissant'], 'category': ['bakeries'], 'minDiscount': ['30'], 'page': ['3']},
        )

    def test_category_api_error_shows_honest_error_without_fake_categories(self):
        self._mock_responses(
            categories=ApiClientError(
                'Raw backend failure details',
                status_code=503,
                code='SERVICE_UNAVAILABLE',
            )
        )

        response = self.client.get('/offers/')

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.context['categories'], ())
        self.assertEqual(len(response.context['offers']), 1)
        self.assertIsNotNone(response.context['categories_error'])
        self.assertIsNotNone(response.context['api_error'])
        self.assertNotContains(response, 'Raw backend failure details')

    def test_offer_api_error_shows_honest_error_without_fake_offers(self):
        self._mock_responses(
            offers=ApiClientError(
                'Internal SQL connection error',
                status_code=503,
                code='SERVICE_UNAVAILABLE',
            )
        )

        response = self.client.get('/offers/')

        self.assertEqual(response.status_code, 200)
        self.assertEqual(len(response.context['categories']), 2)
        self.assertEqual(response.context['offers'], ())
        self.assertIsNone(response.context['pagination'])
        self.assertIsNotNone(response.context['offers_error'])
        self.assertIsNotNone(response.context['api_error'])
        self.assertNotContains(response, 'Internal SQL connection error')
        self.assertNotContains(response, 'Panier de croissants')

    def test_both_api_errors_return_empty_lists_and_no_fake_data(self):
        err = ApiClientError('Down', status_code=503, code='SERVICE_UNAVAILABLE')
        self._mock_responses(categories=err, offers=err)

        response = self.client.get('/offers/')

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.context['categories'], ())
        self.assertEqual(response.context['offers'], ())
        self.assertIsNone(response.context['pagination'])
        self.assertIsNotNone(response.context['api_error'])

    def test_listing_does_not_expose_internal_fields_or_send_session_token(self):
        session = self.client.session
        session['forsa_access_token'] = 'secret-jwt-token'
        session['forsa_refresh_token'] = 'secret-refresh-token'
        session['forsa_user'] = {'id': 'u-1', 'role': 'CUSTOMER', 'email': 'a@b.dz'}
        session.save()

        self._mock_responses()
        response = self.client.get('/offers/')

        self.assertEqual(response.status_code, 200)
        for call in self.api.call_args_list:
            self.assertIsNone(call.kwargs.get('request'))

        rendered_context = repr(response.context['offers'])
        for secret in (
            'merchant-internal-secret',
            'shop-internal-id',
            'category-internal-id',
            'internal moderation note',
            'date-photo.jpg',
        ):
            self.assertNotIn(secret, rendered_context)
            self.assertNotContains(response, secret)


class OfferDetailViewTests(TestCase):
    def setUp(self):
        patcher = patch('catalogue.services.api_request')
        self.api = patcher.start()
        self.addCleanup(patcher.stop)

    def test_detail_success_for_active_offer(self):
        offer_id = 'offer-demo-00000000-0000-0000-0000-000000000001'
        self.api.return_value = {'data': offer_json(id=offer_id, status='ACTIVE')}

        response = self.client.get(f'/offers/{offer_id}/')

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.context['offer'].id, offer_id)
        self.assertEqual(response.context['offer_status'], 'ACTIVE')
        self.assertEqual(response.context['offer_status_label'], 'Disponible')
        self.assertTrue(response.context['is_available'])
        self.assertFalse(response.context['is_read_only'])
        self.assertEqual(response.context['formatted_original_price'], '650 DA')
        self.assertEqual(response.context['formatted_discounted_price'], '250 DA')
        self.assertEqual(response.context['formatted_discount'], '62 %')
        self.assertEqual(
            response.context['formatted_expires_at'],
            '20 décembre 2026 à 19:30',
        )
        self.assertIsNone(response.context['api_error'])

    def test_detail_sold_out_and_expired_are_read_only(self):
        cases = (
            ('SOLD_OUT', 'Épuisé', True, False),
            ('EXPIRED', 'Expiré', False, True),
        )
        for status, label, sold_out, expired in cases:
            with self.subTest(status=status):
                self.api.return_value = {'data': offer_json(status=status)}
                response = self.client.get('/offers/offer-1/')

                self.assertEqual(response.status_code, 200)
                self.assertEqual(response.context['offer_status'], status)
                self.assertEqual(response.context['offer_status_label'], label)
                self.assertFalse(response.context['is_available'])
                self.assertEqual(response.context['is_sold_out'], sold_out)
                self.assertEqual(response.context['is_expired'], expired)
                self.assertTrue(response.context['is_read_only'])

    def test_non_public_and_unknown_statuses_return_404(self):
        for status in (
            'DRAFT',
            'PENDING_VERIFICATION',
            'REJECTED',
            'HIDDEN',
            'ARCHIVED',
            '',
            None,
        ):
            with self.subTest(status=status):
                self.api.return_value = {'data': offer_json(status=status)}
                response = self.client.get('/offers/offer-1/')
                self.assertEqual(response.status_code, 404)

    def test_invalid_offer_ids_are_rejected_before_api_calls(self):
        for bad_id in ('offer.1', 'offer 1', 'x' * 101, '-bad', '_bad'):
            with self.subTest(bad_id=bad_id):
                self.api.reset_mock()
                response = self.client.get(f'/offers/{bad_id}/')
                self.assertEqual(response.status_code, 404)
                self.api.assert_not_called()

    def test_ms2_404_translates_to_django_404(self):
        self.api.side_effect = ApiClientError(
            'Offer not found.', status_code=404, code='NOT_FOUND'
        )

        response = self.client.get('/offers/missing-offer/')

        self.assertEqual(response.status_code, 404)

    def test_ms2_unavailable_shows_honest_error_without_fake_data(self):
        self.api.side_effect = ApiClientError(
            'Connection refused to http://10.0.0.12:3002',
            status_code=503,
            code='SERVICE_UNAVAILABLE',
        )

        response = self.client.get('/offers/offer-1/')

        self.assertEqual(response.status_code, 200)
        self.assertIsNone(response.context['offer'])
        self.assertIsNotNone(response.context['api_error'])
        self.assertNotContains(response, '10.0.0.12')
        self.assertNotContains(response, 'Panier de croissants')

    def test_detail_does_not_expose_internal_or_moderation_fields(self):
        self.api.return_value = {'data': offer_json(status='ACTIVE')}

        response = self.client.get('/offers/offer-1/')

        self.assertEqual(response.status_code, 200)
        context_keys = set().union(
            *(ctx.flatten().keys() for ctx in response.context)
        )

        for forbidden_key in (
            'rejectionReason',
            'rejection_reason',
            'datePhotoUrl',
            'date_photo_url',
            'productExpiryDate',
            'product_expiry_date',
            'merchantId',
            'merchant_id',
            'shopId',
            'shop_id',
            'categoryId',
            'category_id',
        ):
            self.assertNotIn(forbidden_key, context_keys)

        rendered_offer = repr(response.context['offer'])
        for secret in (
            'merchant-internal-secret',
            'shop-internal-id',
            'category-internal-id',
            'internal moderation note',
            'date-photo.jpg',
        ):
            self.assertNotIn(secret, rendered_offer)
            self.assertNotContains(response, secret)

    def test_public_calls_do_not_send_user_session_token(self):
        session = self.client.session
        session['forsa_access_token'] = 'secret-jwt-token'
        session['forsa_refresh_token'] = 'secret-refresh-token'
        session['forsa_user'] = {'id': 'u-1', 'role': 'CUSTOMER', 'email': 'a@b.dz'}
        session.save()

        self.api.return_value = {'data': offer_json()}
        response = self.client.get('/offers/offer-1/')

        self.assertEqual(response.status_code, 200)
        self.api.assert_called_once_with(
            'ms2', 'GET', '/api/offers/offer-1', request=None
        )


class PublicCatalogueNoAuthHeaderTests(TestCase):
    def test_http_requests_omit_authorization_header_even_when_logged_in(self):
        session = self.client.session
        session['forsa_access_token'] = 'secret-jwt-token'
        session['forsa_refresh_token'] = 'secret-refresh-token'
        session['forsa_user'] = {'id': 'u-1', 'role': 'CUSTOMER', 'email': 'a@b.dz'}
        session.save()

        with patch('core.api_client.requests.request') as http_request:
            http_request.return_value.ok = True
            http_request.return_value.status_code = 200
            http_request.return_value.content = b'{"data": []}'
            http_request.return_value.json.side_effect = [
                _categories_json(),
                page_json(offer_json()),
                {'data': offer_json()},
            ]

            list_res = self.client.get('/offers/')
            detail_res = self.client.get('/offers/offer-1/')

        self.assertEqual(list_res.status_code, 200)
        self.assertEqual(detail_res.status_code, 200)
        self.assertEqual(http_request.call_count, 3)
        for call in http_request.call_args_list:
            headers = call.kwargs.get('headers') or {}
            self.assertNotIn('Authorization', headers)


class PublicCatalogueTemplateTests(TestCase):
    def setUp(self):
        patcher = patch('catalogue.services.api_request')
        self.api = patcher.start()
        self.addCleanup(patcher.stop)

    def test_homepage_and_navbar_link_to_public_catalogue(self):
        response = self.client.get('/')
        self.assertEqual(response.status_code, 200)
        self.assertContains(response, 'href="/offers/"')
        self.assertNotContains(response, 'Explorer <span class="forsa-soon">bientôt</span>')

    def test_offer_list_template_renders_cards_missing_photo_and_escapes_html(self):
        xss_offer = offer_json(
            id='offer-xss',
            name='Panier <script>alert(1)</script>',
            description='Description <b>brute</b>',
            photos=[],
        )

        def side_effect(service, method, path, **kwargs):
            if path == '/api/categories':
                return _categories_json()
            return page_json(xss_offer, page=2, total=28, totalPages=3, hasNext=True, hasPrev=True)

        self.api.side_effect = side_effect
        response = self.client.get('/offers/', {'q': 'Panier', 'page': '2'})

        self.assertEqual(response.status_code, 200)
        self.assertContains(response, 'forsa-offer-thumb')
        self.assertNotContains(response, 'style="height:')
        self.assertContains(response, 'Aucune photo')
        self.assertContains(response, 'href="/offers/offer-xss/"')
        self.assertContains(response, 'value="Panier"')
        self.assertContains(response, 'Page <strong>2</strong> sur <strong>3</strong>')
        self.assertContains(response, '&lt;script&gt;alert(1)&lt;/script&gt;')
        self.assertNotContains(response, '<script>alert(1)</script>')

    def test_offer_list_distinguishes_empty_state_from_api_error(self):
        def empty_side_effect(service, method, path, **kwargs):
            if path == '/api/categories':
                return _categories_json()
            return page_json(total=0, totalPages=0)

        self.api.side_effect = empty_side_effect
        empty_res = self.client.get('/offers/')
        self.assertEqual(empty_res.status_code, 200)
        self.assertContains(empty_res, 'Aucune offre disponible')

        def error_side_effect(service, method, path, **kwargs):
            raise ApiClientError('Down', status_code=503, code='SERVICE_UNAVAILABLE')

        self.api.side_effect = error_side_effect
        err_res = self.client.get('/offers/')
        self.assertEqual(err_res.status_code, 200)
        self.assertContains(err_res, "Impossible d'afficher le catalogue")
        self.assertNotContains(err_res, 'Aucune offre disponible')

    def test_offer_detail_template_renders_gallery_statuses_and_error_state(self):
        multi_photo_offer = offer_json(
            id='offer-gallery-1',
            name='Box <script>xss</script>',
            status='SOLD_OUT',
            photos=[
                {'url': 'http://localhost:3002/media/a.jpg', 'sortOrder': 1},
                {'url': 'http://localhost:3002/media/b.jpg', 'sortOrder': 2},
            ],
        )
        self.api.return_value = {'data': multi_photo_offer}
        sold_out_res = self.client.get('/offers/offer-gallery-1/')
        self.assertEqual(sold_out_res.status_code, 200)
        self.assertContains(sold_out_res, 'id="offer-gallery"')
        self.assertContains(sold_out_res, 'forsa-detail-media')
        self.assertNotContains(sold_out_res, 'style="height:')
        self.assertContains(sold_out_res, 'Offre épuisée')
        self.assertContains(sold_out_res, '&lt;script&gt;xss&lt;/script&gt;')
        self.assertNotContains(sold_out_res, '<script>xss</script>')

        self.api.return_value = {'data': offer_json(status='EXPIRED', photos=[])}
        expired_res = self.client.get('/offers/offer-1/')
        self.assertEqual(expired_res.status_code, 200)
        self.assertContains(expired_res, 'Offre expirée')
        self.assertContains(expired_res, 'Aucune photo fournie pour cette offre')

        self.api.side_effect = ApiClientError('Timeout', status_code=504, code='GATEWAY_TIMEOUT')
        err_res = self.client.get('/offers/offer-1/')
        self.assertEqual(err_res.status_code, 200)
        self.assertContains(err_res, 'Offre temporairement indisponible')
        self.assertNotContains(err_res, 'Panier de croissants')
