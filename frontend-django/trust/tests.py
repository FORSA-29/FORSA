"""Focused unit tests for the MS4 Trust & Moderation Django service layer.

All HTTP is mocked: live MS4, MS1, MS2, PostgreSQL, or Docker are not required.
"""

from __future__ import annotations

from datetime import date, datetime, timezone as dt_timezone
from decimal import Decimal
from unittest.mock import MagicMock, patch

from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import Client, RequestFactory, SimpleTestCase, TestCase, override_settings

from core.api_client import (
    SESSION_ACCESS_TOKEN,
    SESSION_REFRESH_TOKEN,
    SESSION_USER,
    ApiClientError,
)
from trust.formatters import (
    EMPTY_VALUE,
    format_confidence,
    format_date_algiers,
    format_date_check_result,
    format_date_check_status,
    format_datetime_algiers,
    format_rating,
    format_report_reason,
    format_report_status,
    format_sanction_type,
    format_verification_status,
)
from trust.forms import (
    AuditLogFilterForm,
    DateCheckDecideForm,
    MerchantRejectForm,
    OfferModerateForm,
    ReportCreateForm,
    ReportResolveForm,
    ReviewCreateForm,
    ReviewDeleteForm,
    ShopLookupForm,
    SuspendAccountForm,
)
from trust.services import (
    MAX_REPORT_PHOTO_BYTES,
    BinaryFileResponse,
    approve_merchant,
    check_review_eligibility,
    decide_date_check,
    delete_admin_review,
    fetch_admin_dashboard,
    fetch_admin_logs,
    fetch_admin_merchants,
    fetch_admin_offers,
    fetch_admin_reports,
    fetch_admin_reviews,
    fetch_admin_users,
    fetch_date_checks,
    fetch_merchant_details,
    fetch_merchant_document_binary,
    fetch_merchant_documents,
    fetch_merchant_received_reviews,
    fetch_my_reports,
    fetch_my_reviews,
    fetch_report_evidence_binary,
    fetch_shop_reviews,
    moderate_offer,
    reactivate_account,
    reject_merchant,
    resolve_date_check_media_url,
    resolve_report,
    submit_report,
    submit_review,
    suspend_account,
)


class CustomerAndMerchantServiceTests(SimpleTestCase):
    def setUp(self):
        self.factory = RequestFactory()
        self.req = self.factory.get('/trust/')

    def test_fetch_shop_reviews_is_public_by_default_and_forwards_pagination(self):
        expected = {'reviews': [], 'summary': {'shopId': 's-1', 'averageRating': 0, 'totalReviews': 0}}
        with patch('trust.services.api_request', return_value=expected) as mock_api:
            res = fetch_shop_reviews('s-1', page=2, limit=25)

        self.assertEqual(res, expected)
        mock_api.assert_called_once_with(
            'ms4',
            'GET',
            '/api/reviews',
            request=None,
            params={'shopId': 's-1', 'page': '2', 'limit': '25'},
        )

    def test_authenticated_customer_and_merchant_endpoints_forward_request(self):
        with patch('trust.services.api_request', return_value={'canReview': True}) as mock_api:
            check_review_eligibility(self.req, 's-1')
        mock_api.assert_called_once_with(
            'ms4',
            'GET',
            '/api/reviews/eligibility',
            request=self.req,
            params={'shopId': 's-1'},
        )

        with patch('trust.services.api_request', return_value={'review': {'id': 'rev-1'}}) as mock_api:
            submit_review(
                self.req,
                shop_id='s-1',
                rating=5,
                comment='  Très bon panier  ',
                offer_id='offer-1',
                reservation_id='res-1',
            )
        mock_api.assert_called_once_with(
            'ms4',
            'POST',
            '/api/reviews',
            request=self.req,
            json_data={
                'shopId': 's-1',
                'rating': 5,
                'offerId': 'offer-1',
                'reservationId': 'res-1',
                'comment': 'Très bon panier',
            },
        )

        with patch('trust.services.api_request', return_value={'reviews': []}) as mock_api:
            fetch_my_reviews(self.req)
        mock_api.assert_called_once_with('ms4', 'GET', '/api/reviews/mine', request=self.req)

        with patch('trust.services.api_request', return_value={'reports': []}) as mock_api:
            fetch_my_reports(self.req)
        mock_api.assert_called_once_with('ms4', 'GET', '/api/reports/mine', request=self.req)

        with patch('trust.services.api_request', return_value={'shopId': 's-1', 'reviews': []}) as mock_api:
            fetch_merchant_received_reviews(self.req, shop_id='s-1')
        mock_api.assert_called_once_with(
            'ms4',
            'GET',
            '/api/reviews/merchant/mine',
            request=self.req,
            params={'shopId': 's-1'},
        )

    def test_authenticated_calls_require_request(self):
        with self.assertRaises(ValueError):
            check_review_eligibility(None, 's-1')  # type: ignore[arg-type]
        with self.assertRaises(ValueError):
            fetch_admin_dashboard(None)  # type: ignore[arg-type]


class ReportUploadTests(SimpleTestCase):
    def setUp(self):
        self.req = RequestFactory().post('/trust/report/')

    def test_submit_report_without_photo_uses_json_body(self):
        with patch('trust.services.api_request', return_value={'report': {'id': 'rep-1'}}) as mock_api:
            res = submit_report(
                self.req,
                shop_id='shop-1',
                reason='EXPIRED_PRODUCT',
                description='Produit périmé constaté lors du retrait.',
                offer_id='offer-9',
            )

        self.assertEqual(res['report']['id'], 'rep-1')
        mock_api.assert_called_once_with(
            'ms4',
            'POST',
            '/api/reports',
            request=self.req,
            json_data={
                'shopId': 'shop-1',
                'reason': 'EXPIRED_PRODUCT',
                'description': 'Produit périmé constaté lors du retrait.',
                'offerId': 'offer-9',
            },
        )

    def test_submit_report_with_photo_uses_multipart_field_photo(self):
        photo = SimpleUploadedFile(
            'evidence.jpg',
            b'\xff\xd8\xff\xe0dummy-jpeg-bytes',
            content_type='image/jpeg',
        )
        with patch('trust.services.api_request', return_value={'report': {'id': 'rep-2'}}) as mock_api:
            submit_report(
                self.req,
                shop_id='shop-1',
                reason='SPOILED_FOOD',
                description='Aliment avarié avec preuve photo jointe.',
                reservation_id='res-5',
                photo=photo,
            )

        mock_api.assert_called_once()
        call_kwargs = mock_api.call_args.kwargs
        self.assertEqual(mock_api.call_args.args, ('ms4', 'POST', '/api/reports'))
        self.assertIs(call_kwargs['request'], self.req)
        self.assertEqual(
            call_kwargs['data'],
            {
                'shopId': 'shop-1',
                'reason': 'SPOILED_FOOD',
                'description': 'Aliment avarié avec preuve photo jointe.',
                'reservationId': 'res-5',
            },
        )
        self.assertIn('photo', call_kwargs['files'])
        name, file_obj, mime = call_kwargs['files']['photo']
        self.assertEqual(name, 'evidence.jpg')
        self.assertIs(file_obj, photo)
        self.assertEqual(mime, 'image/jpeg')

    def test_submit_report_rejects_invalid_photo_types_and_oversize_before_http(self):
        bad_ext = SimpleUploadedFile('malware.pdf', b'%PDF-1.4', content_type='application/pdf')
        bad_mime = SimpleUploadedFile('fake.jpg', b'not-an-image', content_type='text/plain')
        oversized = SimpleUploadedFile(
            'huge.png',
            b'\x89PNG\r\n\x1a\n' + (b'x' * MAX_REPORT_PHOTO_BYTES),
            content_type='image/png',
        )

        for bad_file in (bad_ext, bad_mime, oversized):
            with self.subTest(filename=bad_file.name):
                with patch('trust.services.api_request') as mock_api:
                    with self.assertRaises(ValueError):
                        submit_report(
                            self.req,
                            shop_id='shop-1',
                            reason='OTHER',
                            description='Description suffisamment longue pour valider.',
                            photo=bad_file,
                        )
                    mock_api.assert_not_called()


class AdminServiceTests(SimpleTestCase):
    def setUp(self):
        self.req = RequestFactory().get('/admin/')

    def test_admin_read_and_moderation_endpoints(self):
        with patch('trust.services.api_request', return_value={'kpis': {}}) as mock_api:
            fetch_admin_dashboard(self.req)
        mock_api.assert_called_once_with('ms4', 'GET', '/api/admin/dashboard', request=self.req)

        with patch('trust.services.api_request', return_value={'logs': [], 'pagination': {}}) as mock_api:
            fetch_admin_logs(
                self.req,
                page=2,
                limit=50,
                action='MERCHANT_APPROVED',
                actor_id='admin-1',
                target_type='SHOP',
                target_id='s-1',
                q='  motif  ',
                from_date='2026-12-01',
                to_date='2026-12-14',
            )
        mock_api.assert_called_once_with(
            'ms4',
            'GET',
            '/api/admin/logs',
            request=self.req,
            params={
                'page': '2',
                'limit': '50',
                'action': 'MERCHANT_APPROVED',
                'actorId': 'admin-1',
                'targetType': 'SHOP',
                'targetId': 's-1',
                'q': 'motif',
                'from': '2026-12-01',
                'to': '2026-12-14',
            },
        )

        with patch('trust.services.api_request', return_value={'merchants': []}) as mock_api:
            fetch_admin_merchants(self.req, status='pending', page=1, limit=20)
        mock_api.assert_called_once_with(
            'ms4',
            'GET',
            '/api/admin/merchants',
            request=self.req,
            params={'status': 'PENDING', 'page': '1', 'limit': '20'},
        )

        with patch('trust.services.api_request', return_value={'merchant': {}}) as mock_api:
            fetch_merchant_details(self.req, 'shop-1')
        mock_api.assert_called_once_with('ms4', 'GET', '/api/admin/merchants/shop-1', request=self.req)

        with patch('trust.services.api_request', return_value={'documents': []}) as mock_api:
            fetch_merchant_documents(self.req, 'shop-1')
        mock_api.assert_called_once_with(
            'ms4', 'GET', '/api/admin/merchants/shop-1/documents', request=self.req
        )

        with patch('trust.services.api_request', return_value={'merchant': {}}) as mock_api:
            approve_merchant(self.req, 'shop-1')
        mock_api.assert_called_once_with(
            'ms4', 'POST', '/api/admin/merchants/shop-1/approve', request=self.req
        )

        with patch('trust.services.api_request', return_value={'merchant': {}}) as mock_api:
            reject_merchant(self.req, 'shop-1', reason='  Documents illisibles  ')
        mock_api.assert_called_once_with(
            'ms4',
            'POST',
            '/api/admin/merchants/shop-1/reject',
            request=self.req,
            json_data={'reason': 'Documents illisibles'},
        )

        with patch('trust.services.api_request', return_value={'offers': []}) as mock_api:
            fetch_admin_offers(self.req, page=1, limit=15)
        mock_api.assert_called_once_with(
            'ms4',
            'GET',
            '/api/admin/offers',
            request=self.req,
            params={'page': '1', 'limit': '15'},
        )

        with patch('trust.services.api_request', return_value={'offer': {}}) as mock_api:
            moderate_offer(self.req, 'offer-1', action='REJECT', reason='Date invalide')
        mock_api.assert_called_once_with(
            'ms4',
            'POST',
            '/api/admin/offers/offer-1/moderate',
            request=self.req,
            json_data={'action': 'REJECT', 'reason': 'Date invalide'},
        )

        with patch('trust.services.api_request', return_value={'users': []}) as mock_api:
            fetch_admin_users(self.req, page=1, limit=20)
        mock_api.assert_called_once_with(
            'ms4',
            'GET',
            '/api/admin/users',
            request=self.req,
            params={'page': '1', 'limit': '20'},
        )

        with patch('trust.services.api_request', return_value={'alreadySuspended': False}) as mock_api:
            suspend_account(self.req, 'u-1', reason='Abus répétés', target_type='ACCOUNT')
        mock_api.assert_called_once_with(
            'ms4',
            'POST',
            '/api/admin/accounts/u-1/suspend',
            request=self.req,
            json_data={'reason': 'Abus répétés', 'targetType': 'ACCOUNT'},
        )

        with patch('trust.services.api_request', return_value={'merchant': {}}) as mock_api:
            reactivate_account(self.req, 'shop-1', target_type='SHOP')
        mock_api.assert_called_once_with(
            'ms4',
            'POST',
            '/api/admin/accounts/shop-1/reactivate',
            request=self.req,
            json_data={'targetType': 'SHOP'},
        )

        with patch('trust.services.api_request', return_value={'reports': []}) as mock_api:
            fetch_admin_reports(self.req, status='open', shop_id='shop-1', page=1, limit=20)
        mock_api.assert_called_once_with(
            'ms4',
            'GET',
            '/api/admin/reports',
            request=self.req,
            params={'status': 'OPEN', 'page': '1', 'limit': '20', 'shopId': 'shop-1'},
        )

        with patch('trust.services.api_request', return_value={'report': {}}) as mock_api:
            resolve_report(self.req, 'rep-1', status='DISMISSED', resolution_note='Non fondé')
        mock_api.assert_called_once_with(
            'ms4',
            'POST',
            '/api/admin/reports/rep-1/resolve',
            request=self.req,
            json_data={'status': 'DISMISSED', 'resolutionNote': 'Non fondé'},
        )

        with patch('trust.services.api_request', return_value={'reviews': []}) as mock_api:
            fetch_admin_reviews(self.req, shop_id='shop-1', page=1, limit=20)
        mock_api.assert_called_once_with(
            'ms4',
            'GET',
            '/api/admin/reviews',
            request=self.req,
            params={'page': '1', 'limit': '20', 'shopId': 'shop-1'},
        )

        with patch('trust.services.api_request', return_value={'dateChecks': []}) as mock_api:
            fetch_date_checks(self.req, status='manual', page=1, limit=20)
        mock_api.assert_called_once_with(
            'ms4',
            'GET',
            '/api/admin/date-checks',
            request=self.req,
            params={'status': 'manual', 'page': '1', 'limit': '20'},
        )

        with patch('trust.services.api_request', return_value={'dateCheck': {}}) as mock_api:
            decide_date_check(self.req, 'dc-1', decision='APPROVE', note='Lisible')
        mock_api.assert_called_once_with(
            'ms4',
            'POST',
            '/api/admin/date-checks/dc-1/decide',
            request=self.req,
            json_data={'decision': 'APPROVE', 'note': 'Lisible'},
        )

    def test_delete_review_preserves_optional_json_body(self):
        expected = {'deleted': True, 'reviewId': 'rev-1'}
        with patch('trust.services.api_request', return_value=expected) as mock_api:
            res = delete_admin_review(self.req, 'rev-1', reason='Propos injurieux')

        self.assertEqual(res, expected)
        mock_api.assert_called_once_with(
            'ms4',
            'DELETE',
            '/api/admin/reviews/rev-1',
            request=self.req,
            json_data={'reason': 'Propos injurieux'},
        )

        with patch('trust.services.api_request', return_value=expected) as mock_api:
            delete_admin_review(self.req, 'rev-1')
        mock_api.assert_called_once_with(
            'ms4',
            'DELETE',
            '/api/admin/reviews/rev-1',
            request=self.req,
            json_data={},
        )


class BinaryProxyAndErrorTests(SimpleTestCase):
    def setUp(self):
        self.req = RequestFactory().get('/admin/')

    def test_binary_merchant_document_and_evidence_preserve_headers_and_bytes(self):
        raw_doc = MagicMock(
            status_code=200,
            content=b'%PDF-1.7-binary',
            headers={
                'Content-Type': 'application/pdf',
                'Content-Disposition': 'inline; filename="Registre_Commerce.pdf"',
            },
        )
        with patch('trust.services.api_raw_request', return_value=raw_doc) as mock_raw:
            doc = fetch_merchant_document_binary(self.req, 'shop-1', 'rc.pdf')

        self.assertIsInstance(doc, BinaryFileResponse)
        self.assertEqual(doc.content, b'%PDF-1.7-binary')
        self.assertEqual(doc.status_code, 200)
        self.assertEqual(doc.content_type, 'application/pdf')
        self.assertEqual(doc.filename, 'Registre_Commerce.pdf')
        mock_raw.assert_called_once_with(
            'ms4',
            'GET',
            '/api/admin/merchants/shop-1/documents/rc.pdf',
            request=self.req,
        )

        raw_evidence = MagicMock(
            status_code=200,
            content=b'\x89PNG\r\n\x1a\nimg',
            headers={
                'Content-Type': 'image/png',
                'Content-Disposition': 'attachment; filename="report-abc.png"',
            },
        )
        with patch('trust.services.api_raw_request', return_value=raw_evidence) as mock_raw:
            ev = fetch_report_evidence_binary(self.req, '/api/reports/evidence/report-abc.png')

        self.assertEqual(ev.content, b'\x89PNG\r\n\x1a\nimg')
        self.assertEqual(ev.content_type, 'image/png')
        self.assertEqual(ev.filename, 'report-abc.png')
        mock_raw.assert_called_once_with(
            'ms4',
            'GET',
            '/api/reports/evidence/report-abc.png',
            request=self.req,
        )

    def test_binary_proxies_reject_traversal_before_http(self):
        for bad_name in ('../secret.pdf', 'a/b.png', '..\\win.png', 'file%2e%2e.jpg'):
            with self.subTest(bad_name=bad_name):
                with patch('trust.services.api_raw_request') as mock_raw:
                    with self.assertRaises(ValueError):
                        fetch_merchant_document_binary(self.req, 'shop-1', bad_name)
                    with self.assertRaises(ValueError):
                        fetch_report_evidence_binary(self.req, bad_name)
                    mock_raw.assert_not_called()

    def test_upstream_errors_and_malformed_payloads_are_not_hidden(self):
        with patch(
            'trust.services.api_request',
            side_effect=ApiClientError('Conflict', status_code=409, code='CONFLICT'),
        ):
            with self.assertRaises(ApiClientError) as ctx:
                approve_merchant(self.req, 'shop-1')
        self.assertEqual(ctx.exception.status_code, 409)

        with patch(
            'trust.services.api_raw_request',
            side_effect=ApiClientError('Forbidden', status_code=403, code='FORBIDDEN'),
        ):
            with self.assertRaises(ApiClientError) as ctx:
                fetch_report_evidence_binary(self.req, 'report-1.jpg')
        self.assertEqual(ctx.exception.status_code, 403)

        with patch('trust.services.api_request', return_value=['unexpected-list']):
            with self.assertRaises(ApiClientError) as ctx:
                fetch_admin_dashboard(self.req)
        self.assertEqual(ctx.exception.code, 'BAD_GATEWAY')


@override_settings(
    FORSA_MEDIA_BASE_URL='http://localhost:3002/media',
    FORSA_SERVICES={'ms2': 'http://localhost:3002'},
)
class DateCheckMediaUrlTests(SimpleTestCase):
    def test_accepts_relative_media_and_trusted_origin(self):
        self.assertEqual(
            resolve_date_check_media_url('/media/date-photo.jpg'),
            'http://localhost:3002/media/date-photo.jpg',
        )
        self.assertEqual(
            resolve_date_check_media_url('http://localhost:3002/media/date-photo.jpg'),
            'http://localhost:3002/media/date-photo.jpg',
        )

    def test_rejects_untrusted_hosts_unsafe_schemes_credentials_and_traversal(self):
        for unsafe in (
            None,
            '',
            'https://evil.example/date.jpg',
            'http://169.254.169.254/latest/meta-data',
            'http://user:pass@localhost:3002/media/date.jpg',
            '//localhost:3002/media/date.jpg',
            'http://localhost:3002/admin/merchants/shop-1/approve',
            'http://localhost:3002/media/sub/date.jpg',
            'http://localhost:3002/media/%2e%2e/secret.jpg',
            'http://localhost:3002/media/date.jpg?x=1',
            'http://localhost:3002/media/date.jpg#frag',
            'http://localhost:3002/media/.hidden.jpg',
            'javascript:alert(1)',
            'data:image/png;base64,AAA',
            'file:///etc/passwd',
            '/media/../secret.jpg',
            '/media/sub/file.jpg',
            '/media/date.jpg?x=1',
            '/uploads/other.jpg',
        ):
            with self.subTest(unsafe=unsafe):
                self.assertIsNone(resolve_date_check_media_url(unsafe))


class TrustFormTests(SimpleTestCase):
    def test_shop_lookup_form_accepts_safe_ids_and_rejects_traversal(self):
        self.assertTrue(ShopLookupForm(data={'shopId': 'shop-pending-1'}).is_valid())
        self.assertFalse(ShopLookupForm(data={'shopId': '../other'}).is_valid())
        self.assertFalse(ShopLookupForm(data={'shopId': ''}).is_valid())

    def test_review_create_form_rating_boundaries_and_comment_length(self):
        for valid_rating in (1, 3, 5):
            form = ReviewCreateForm(
                data={'shopId': 's-1', 'rating': valid_rating, 'comment': 'x' * 1000}
            )
            self.assertTrue(form.is_valid(), msg=form.errors)
            self.assertNotIn('role', form.fields)

        for bad_rating in (0, 6, 'abc', '', 3.5):
            with self.subTest(bad_rating=bad_rating):
                form = ReviewCreateForm(data={'shopId': 's-1', 'rating': bad_rating})
                self.assertFalse(form.is_valid())
                self.assertIn('rating', form.errors)

        too_long = ReviewCreateForm(
            data={'shopId': 's-1', 'rating': 4, 'comment': 'x' * 1001}
        )
        self.assertFalse(too_long.is_valid())
        self.assertIn('comment', too_long.errors)

    def test_report_create_form_reasons_description_boundaries_and_uploads(self):
        for reason in (
            'EXPIRED_PRODUCT',
            'SPOILED_FOOD',
            'SHOP_CLOSED',
            'WRONG_QUANTITY',
            'HYGIENE_ISSUE',
            'MISLEADING_OFFER',
            'OTHER',
        ):
            form = ReportCreateForm(
                data={'shopId': 's-1', 'reason': reason, 'description': 'x' * 10}
            )
            self.assertTrue(form.is_valid(), msg=form.errors)

        bad_reason = ReportCreateForm(
            data={'shopId': 's-1', 'reason': 'SPAM', 'description': 'x' * 15}
        )
        self.assertFalse(bad_reason.is_valid())
        self.assertIn('reason', bad_reason.errors)

        short_desc = ReportCreateForm(
            data={'shopId': 's-1', 'reason': 'OTHER', 'description': 'trop court'}
        )
        # "trop court" is 10 chars; 9 chars must fail
        too_short = ReportCreateForm(
            data={'shopId': 's-1', 'reason': 'OTHER', 'description': '123456789'}
        )
        self.assertTrue(short_desc.is_valid())
        self.assertFalse(too_short.is_valid())
        self.assertIn('description', too_short.errors)

        max_desc = ReportCreateForm(
            data={'shopId': 's-1', 'reason': 'OTHER', 'description': 'a' * 2000}
        )
        over_desc = ReportCreateForm(
            data={'shopId': 's-1', 'reason': 'OTHER', 'description': 'a' * 2001}
        )
        self.assertTrue(max_desc.is_valid())
        self.assertFalse(over_desc.is_valid())

        # Valid upload at exact 5 MB boundary
        valid_photo = SimpleUploadedFile(
            'proof.webp',
            b'RIFF1234WEBP' + (b'a' * (MAX_REPORT_PHOTO_BYTES - 12)),
            content_type='image/webp',
        )
        form_with_photo = ReportCreateForm(
            data={'shopId': 's-1', 'reason': 'HYGIENE_ISSUE', 'description': 'Preuve photo valide.'},
            files={'photo': valid_photo},
        )
        self.assertTrue(form_with_photo.is_valid(), msg=form_with_photo.errors)

        invalid_uploads = (
            SimpleUploadedFile('doc.pdf', b'%PDF-1.4', content_type='application/pdf'),
            SimpleUploadedFile('photo.jpg', b'hello', content_type='text/plain'),
            SimpleUploadedFile('empty.png', b'', content_type='image/png'),
            SimpleUploadedFile(
                'oversized.jpg',
                b'x' * (MAX_REPORT_PHOTO_BYTES + 1),
                content_type='image/jpeg',
            ),
        )
        for bad_photo in invalid_uploads:
            with self.subTest(photo=bad_photo.name, mime=bad_photo.content_type):
                bad_form = ReportCreateForm(
                    data={
                        'shopId': 's-1',
                        'reason': 'OTHER',
                        'description': 'Description valide avec preuve invalide.',
                    },
                    files={'photo': bad_photo},
                )
                self.assertFalse(bad_form.is_valid())
                self.assertIn('photo', bad_form.errors)

    def test_moderation_forms_enforce_backend_limits_without_role_fields(self):
        self.assertFalse(MerchantRejectForm(data={'reason': 'abcd'}).is_valid())
        self.assertTrue(MerchantRejectForm(data={'reason': 'abcde'}).is_valid())

        self.assertTrue(OfferModerateForm(data={'action': 'APPROVE', 'reason': 'OK'}).is_valid())
        self.assertTrue(OfferModerateForm(data={'action': 'REJECT', 'reason': 'Date floue'}).is_valid())
        for invalid_action in ('HIDE', 'UNHIDE', 'DELETE', 'approve', ''):
            with self.subTest(invalid_action=invalid_action):
                self.assertFalse(OfferModerateForm(data={'action': invalid_action}).is_valid())
        self.assertFalse(
            OfferModerateForm(data={'action': 'REJECT', 'reason': 'x' * 1001}).is_valid()
        )

        self.assertTrue(DateCheckDecideForm(data={'decision': 'APPROVE', 'note': 'Lisible'}).is_valid())
        self.assertTrue(DateCheckDecideForm(data={'decision': 'REJECT', 'note': 'Expirée'}).is_valid())
        for invalid_decision in ('HIDE', 'UNHIDE', 'AUTO_DECIDED', 'MAYBE', ''):
            with self.subTest(invalid_decision=invalid_decision):
                self.assertFalse(
                    DateCheckDecideForm(data={'decision': invalid_decision}).is_valid()
                )
        self.assertFalse(
            DateCheckDecideForm(data={'decision': 'APPROVE', 'note': 'x' * 1001}).is_valid()
        )

        self.assertTrue(ReportResolveForm(data={'status': 'RESOLVED'}).is_valid())
        self.assertTrue(
            ReportResolveForm(data={'status': 'DISMISSED', 'resolutionNote': 'RAS'}).is_valid()
        )
        self.assertFalse(ReportResolveForm(data={'status': 'OPEN'}).is_valid())

        self.assertTrue(ReviewDeleteForm(data={'reason': 'x' * 500}).is_valid())
        self.assertFalse(ReviewDeleteForm(data={'reason': 'x' * 501}).is_valid())

        suspend_form = SuspendAccountForm(
            data={'reason': 'Motif valide', 'targetType': 'SHOP'}
        )
        self.assertTrue(suspend_form.is_valid())
        self.assertNotIn('role', suspend_form.fields)
        self.assertFalse(SuspendAccountForm(data={'reason': 'abcd'}).is_valid())
        self.assertFalse(
            SuspendAccountForm(data={'reason': 'Motif valide', 'targetType': 'ADMIN'}).is_valid()
        )

    def test_audit_log_filter_form_matches_ms4_page_limit_and_date_rules(self):
        valid = AuditLogFilterForm(
            data={
                'page': '1',
                'limit': '20',
                'action': 'MERCHANT_APPROVED',
                'from': '2026-12-01',
                'to': '2026-12-01',
            }
        )
        self.assertTrue(valid.is_valid(), msg=valid.errors)
        self.assertEqual(valid.cleaned_data['page'], 1)
        self.assertEqual(valid.cleaned_data['limit'], 20)

        valid_iso = AuditLogFilterForm(
            data={
                'from': '2026-12-01T08:00:00Z',
                'to': '2026-12-01T18:30:00+01:00',
            }
        )
        self.assertTrue(valid_iso.is_valid(), msg=valid_iso.errors)

        for bad_page in ('0', '-1', '1.5', '1e2', '²', '1000001'):
            with self.subTest(bad_page=bad_page):
                f = AuditLogFilterForm(data={'page': bad_page})
                self.assertFalse(f.is_valid())
                self.assertIn('page', f.errors)

        for bad_limit in ('0', '101', '2.5', 'abc'):
            with self.subTest(bad_limit=bad_limit):
                f = AuditLogFilterForm(data={'limit': bad_limit})
                self.assertFalse(f.is_valid())
                self.assertIn('limit', f.errors)

        for bad_date in ('2026-02-30', '2026-12-01T10:00', 'not-a-date'):
            with self.subTest(bad_date=bad_date):
                f_from = AuditLogFilterForm(data={'from': bad_date})
                self.assertFalse(f_from.is_valid())
                self.assertIn('from', f_from.errors)

                f_to = AuditLogFilterForm(data={'to': bad_date})
                self.assertFalse(f_to.is_valid())
                self.assertIn('to', f_to.errors)

        reversed_range = AuditLogFilterForm(
            data={'from': '2026-12-10', 'to': '2026-12-01'}
        )
        self.assertFalse(reversed_range.is_valid())
        self.assertIn('from', reversed_range.errors)


class TrustFormatterTests(SimpleTestCase):
    def test_enum_labels_cover_all_ms4_enums_and_missing_values(self):
        self.assertEqual(format_verification_status('PENDING'), 'En attente')
        self.assertEqual(format_verification_status('approved'), 'Approuvée')
        self.assertEqual(format_report_reason('EXPIRED_PRODUCT'), 'Produit périmé / DLC dépassée')
        self.assertEqual(format_report_status('DISMISSED'), 'Classé sans suite')
        self.assertEqual(format_date_check_result('EXPIRED_DATE'), 'Date expirée')
        self.assertEqual(format_date_check_status('MANUAL_REVIEW'), 'Contrôle manuel requis')
        self.assertEqual(format_sanction_type('MERCHANT_SUSPENSION'), 'Suspension boutique')

        for fn in (
            format_verification_status,
            format_report_reason,
            format_report_status,
            format_date_check_result,
            format_date_check_status,
            format_sanction_type,
        ):
            self.assertEqual(fn(None), EMPTY_VALUE)
            self.assertEqual(fn(''), EMPTY_VALUE)
            self.assertEqual(fn(123), EMPTY_VALUE)
        self.assertEqual(format_report_status('CUSTOM_VALUE'), 'CUSTOM_VALUE')

    def test_datetime_rating_and_confidence_formatting(self):
        # 23:30 UTC on Dec 20 -> 00:30 UTC+1 on Dec 21 in Africa/Algiers
        self.assertEqual(
            format_datetime_algiers('2026-12-20T23:30:00Z'),
            '21 décembre 2026 à 00:30',
        )
        self.assertEqual(
            format_datetime_algiers(datetime(2026, 5, 1, 9, 5, tzinfo=dt_timezone.utc)),
            '1 mai 2026 à 10:05',
        )
        self.assertEqual(format_date_algiers('2026-12-20T23:30:00Z'), '21 décembre 2026')
        self.assertEqual(format_date_algiers(date(2026, 3, 15)), '15 mars 2026')
        self.assertEqual(format_datetime_algiers('invalid'), EMPTY_VALUE)
        self.assertEqual(format_datetime_algiers(None), EMPTY_VALUE)

        self.assertEqual(format_rating(4.5), '4,5 / 5')
        self.assertEqual(format_rating(Decimal('4.75')), '4,8 / 5')
        self.assertEqual(format_rating(5, include_scale=False), '5,0')
        for bad_rating in (None, True, -0.1, 5.1, 'abc', float('nan')):
            self.assertEqual(format_rating(bad_rating), EMPTY_VALUE)

        self.assertEqual(format_confidence(0.876), '88 %')
        self.assertEqual(format_confidence(1), '100 %')
        for bad_conf in (None, False, -0.1, 1.2, 'abc', float('inf')):
            self.assertEqual(format_confidence(bad_conf), EMPTY_VALUE)


def _login_session(
    client: Client,
    *,
    role: str = 'CUSTOMER',
    shop_id: str | None = None,
    shop_status: str | None = None,
    access_token: str = 'secret-jwt-access',
    refresh_token: str = 'secret-jwt-refresh',
):
    session = client.session
    user = {
        'id': f'user-{role.lower()}',
        'email': f'{role.lower()}@forsa.dz',
        'fullName': f'Test {role}',
        'role': role,
        'status': 'ACTIVE',
    }
    if shop_id:
        user['shopId'] = shop_id
    if shop_status:
        user['shopStatus'] = shop_status
        user['shop'] = {'id': shop_id or 's-1', 'status': shop_status}
    session[SESSION_ACCESS_TOKEN] = access_token
    session[SESSION_REFRESH_TOKEN] = refresh_token
    session[SESSION_USER] = user
    session.save()


class PublicShopLookupAndReviewsViewTests(TestCase):
    def test_trust_hub_and_shop_lookup_flow(self):
        hub_res = self.client.get('/trust/')
        self.assertEqual(hub_res.status_code, 200)
        self.assertContains(hub_res, '/trust/shops/')

        lookup_res = self.client.get('/trust/shops/', {'shopId': 's-1'})
        self.assertRedirects(lookup_res, '/trust/shops/s-1/reviews/', fetch_redirect_response=False)

        invalid_lookup = self.client.get('/trust/shops/', {'shopId': '../secret'})
        self.assertEqual(invalid_lookup.status_code, 200)
        self.assertContains(invalid_lookup, 'Identifiant invalide')

    def test_shop_reviews_renders_pagination_empty_state_error_and_rejects_bad_id(self):
        with patch('trust.views.fetch_shop_reviews') as mock_fetch:
            bad_res = self.client.get('/trust/shops/-bad-id/reviews/')
            self.assertEqual(bad_res.status_code, 404)
            mock_fetch.assert_not_called()

        with patch(
            'trust.views.fetch_shop_reviews',
            return_value={
                'reviews': [
                    {
                        'id': 'rev-1',
                        'rating': 5,
                        'comment': 'Super panier !',
                        'createdAt': '2026-12-10T10:00:00Z',
                        'displayName': 'Karim B.',
                    }
                ],
                'summary': {'shopId': 's-1', 'averageRating': 4.8, 'totalReviews': 12},
                'pagination': {'page': 2, 'limit': 10, 'total': 12, 'totalPages': 2},
            },
        ) as mock_fetch:
            ok_res = self.client.get('/trust/shops/s-1/reviews/', {'page': '2'})

        mock_fetch.assert_called_once_with('s-1', page=2, limit=10, request=None)
        self.assertEqual(ok_res.status_code, 200)
        self.assertContains(ok_res, '4,8 / 5')
        self.assertContains(ok_res, 'Super panier !')
        self.assertContains(ok_res, 'Page <strong>2</strong> sur <strong>2</strong>')
        self.assertContains(ok_res, '?page=1')

        with patch(
            'trust.views.fetch_shop_reviews',
            return_value={
                'reviews': [],
                'summary': {'shopId': 's-1', 'averageRating': 0, 'totalReviews': 0},
                'pagination': {'page': 1, 'limit': 10, 'total': 0, 'totalPages': 1},
            },
        ) as mock_fetch:
            empty_res = self.client.get('/trust/shops/s-1/reviews/', {'page': 'abc'})
        mock_fetch.assert_called_once_with('s-1', page=1, limit=10, request=None)
        self.assertContains(empty_res, 'Aucun avis publié')

        with patch(
            'trust.views.fetch_shop_reviews',
            side_effect=ApiClientError('Down', status_code=503, code='SERVICE_UNAVAILABLE'),
        ):
            err_res = self.client.get('/trust/shops/s-1/reviews/')
        self.assertEqual(err_res.status_code, 200)
        self.assertContains(err_res, 'Impossible de charger les avis')
        self.assertNotContains(err_res, 'Aucun avis publié')


class CustomerEligibilityReviewAndReportViewTests(TestCase):
    def test_eligibility_requires_customer_role(self):
        anon_res = self.client.get('/trust/shops/s-1/eligibility/')
        self.assertRedirects(
            anon_res,
            '/login/?next=%2Ftrust%2Fshops%2Fs-1%2Feligibility%2F',
            fetch_redirect_response=False,
        )

        for non_customer in ('MERCHANT', 'ADMIN'):
            with self.subTest(role=non_customer):
                c = Client()
                _login_session(c, role=non_customer)
                res = c.get('/trust/shops/s-1/eligibility/')
                self.assertRedirects(res, '/trust/', fetch_redirect_response=False)

    def test_eligibility_displays_real_ms4_flags_and_ms3_notice_without_leaking_tokens(self):
        _login_session(self.client, role='CUSTOMER')
        with patch(
            'trust.views.check_review_eligibility',
            return_value={
                'shopId': 's-1',
                'hasPickedUp': False,
                'canReview': False,
                'canReport': False,
                'alreadyReported': False,
                'eligibleReservationIds': [],
            },
        ):
            res = self.client.get('/trust/shops/s-1/eligibility/')

        self.assertEqual(res.status_code, 200)
        self.assertContains(res, 'Aucun retrait validé')
        self.assertContains(res, 'MS3')
        self.assertNotContains(res, 'Publier mon avis')
        self.assertNotContains(res, 'secret-jwt-access')
        self.assertNotContains(res, 'secret-jwt-refresh')

    def test_review_submission_enforces_csrf_eligibility_and_handles_ms4_errors(self):
        csrf_client = Client(enforce_csrf_checks=True)
        _login_session(csrf_client, role='CUSTOMER')
        with patch(
            'trust.views.check_review_eligibility',
            return_value={
                'shopId': 's-1',
                'hasPickedUp': True,
                'canReview': True,
                'canReport': True,
                'alreadyReported': False,
                'eligibleReservationIds': ['res-1'],
            },
        ):
            get_res = csrf_client.get('/trust/shops/s-1/eligibility/')
            no_csrf = csrf_client.post(
                '/trust/shops/s-1/eligibility/',
                {'form_type': 'review', 'shopId': 's-1', 'rating': '5'},
            )
        self.assertEqual(no_csrf.status_code, 403)

        csrf_token = get_res.cookies['csrftoken'].value
        with (
            patch(
                'trust.views.check_review_eligibility',
                return_value={
                    'shopId': 's-1',
                    'hasPickedUp': True,
                    'canReview': True,
                    'canReport': False,
                    'alreadyReported': False,
                    'eligibleReservationIds': ['res-1'],
                },
            ),
            patch('trust.views.submit_review', return_value={'review': {'id': 'rev-9'}}) as mock_submit,
        ):
            ok_res = csrf_client.post(
                '/trust/shops/s-1/eligibility/',
                {
                    'form_type': 'review',
                    'shopId': 's-1',
                    'reservationId': 'res-1',
                    'rating': '5',
                    'comment': 'Excellent !',
                },
                HTTP_X_CSRFTOKEN=csrf_token,
            )
        self.assertRedirects(ok_res, '/trust/shops/s-1/reviews/', fetch_redirect_response=False)
        mock_submit.assert_called_once()
        self.assertEqual(mock_submit.call_args.kwargs['shop_id'], 's-1')

        # Mismatched tampered POST shopId must be rejected before submit_review
        _login_session(self.client, role='CUSTOMER')
        with (
            patch(
                'trust.views.check_review_eligibility',
                return_value={
                    'shopId': 's-1',
                    'hasPickedUp': True,
                    'canReview': True,
                    'canReport': True,
                    'alreadyReported': False,
                    'eligibleReservationIds': ['res-1'],
                },
            ),
            patch('trust.views.submit_review') as mock_submit,
        ):
            tampered_res = self.client.post(
                '/trust/shops/s-1/eligibility/',
                {'form_type': 'review', 'shopId': 'other-shop', 'rating': '5'},
            )
        self.assertEqual(tampered_res.status_code, 200)
        mock_submit.assert_not_called()

        # When canReview=False, submission is blocked before calling submit_review
        with (
            patch(
                'trust.views.check_review_eligibility',
                return_value={
                    'shopId': 's-1',
                    'hasPickedUp': False,
                    'canReview': False,
                    'canReport': False,
                    'alreadyReported': False,
                    'eligibleReservationIds': [],
                },
            ),
            patch('trust.views.submit_review') as mock_submit,
        ):
            ineligible_res = self.client.post(
                '/trust/shops/s-1/eligibility/',
                {'form_type': 'review', 'shopId': 's-1', 'rating': '4'},
            )
        self.assertEqual(ineligible_res.status_code, 200)
        mock_submit.assert_not_called()

        # Upstream error does not fake success
        with (
            patch(
                'trust.views.check_review_eligibility',
                return_value={
                    'shopId': 's-1',
                    'hasPickedUp': True,
                    'canReview': True,
                    'canReport': True,
                    'alreadyReported': False,
                    'eligibleReservationIds': ['res-1'],
                },
            ),
            patch(
                'trust.views.submit_review',
                side_effect=ApiClientError('Avis déjà publié.', status_code=409, code='CONFLICT'),
            ),
        ):
            err_res = self.client.post(
                '/trust/shops/s-1/eligibility/',
                {'form_type': 'review', 'shopId': 's-1', 'reservationId': 'res-1', 'rating': '5'},
            )
        self.assertEqual(err_res.status_code, 200)
        self.assertContains(err_res, 'Avis déjà publié.')

    def test_report_submission_success_with_photo_and_failure_states(self):
        _login_session(self.client, role='CUSTOMER')
        photo = SimpleUploadedFile('proof.jpg', b'\xff\xd8\xff\xe0img', content_type='image/jpeg')

        with (
            patch(
                'trust.views.check_review_eligibility',
                return_value={
                    'shopId': 's-1',
                    'hasPickedUp': True,
                    'canReview': False,
                    'canReport': True,
                    'alreadyReported': False,
                    'eligibleReservationIds': [],
                },
            ),
            patch(
                'trust.views.submit_report',
                return_value={'report': {'id': 'rep-1'}, 'merchantAutoSuspended': True},
            ) as mock_report,
        ):
            ok_res = self.client.post(
                '/trust/shops/s-1/eligibility/',
                {
                    'form_type': 'report',
                    'shopId': 's-1',
                    'reason': 'EXPIRED_PRODUCT',
                    'description': 'Produit périmé constaté en magasin.',
                    'photo': photo,
                },
            )
        self.assertRedirects(ok_res, '/trust/activity/', fetch_redirect_response=False)
        mock_report.assert_called_once()
        self.assertIsNotNone(mock_report.call_args.kwargs['photo'])

        with (
            patch(
                'trust.views.check_review_eligibility',
                return_value={
                    'shopId': 's-1',
                    'hasPickedUp': True,
                    'canReview': False,
                    'canReport': True,
                    'alreadyReported': False,
                    'eligibleReservationIds': [],
                },
            ),
            patch(
                'trust.views.submit_report',
                side_effect=ApiClientError('Signalement déjà ouvert.', status_code=409, code='CONFLICT'),
            ),
        ):
            err_res = self.client.post(
                '/trust/shops/s-1/eligibility/',
                {
                    'form_type': 'report',
                    'shopId': 's-1',
                    'reason': 'OTHER',
                    'description': 'Description détaillée valide de anomalie.',
                },
            )
        self.assertEqual(err_res.status_code, 200)
        self.assertContains(err_res, 'Signalement déjà ouvert.')


class PersonalActivityAndMerchantReviewsTests(TestCase):
    def test_my_activity_requires_customer_and_renders_empty_data_and_errors(self):
        anon = self.client.get('/trust/activity/')
        self.assertRedirects(anon, '/login/?next=%2Ftrust%2Factivity%2F', fetch_redirect_response=False)

        merchant_client = Client()
        _login_session(merchant_client, role='MERCHANT')
        self.assertRedirects(merchant_client.get('/trust/activity/'), '/trust/', fetch_redirect_response=False)

        _login_session(self.client, role='CUSTOMER')
        with (
            patch('trust.views.fetch_my_reviews', return_value={'reviews': []}),
            patch('trust.views.fetch_my_reports', return_value={'reports': []}),
        ):
            empty_res = self.client.get('/trust/activity/')
        self.assertEqual(empty_res.status_code, 200)
        self.assertContains(empty_res, 'aucun avis')
        self.assertContains(empty_res, 'aucun signalement')

        with (
            patch(
                'trust.views.fetch_my_reviews',
                return_value={
                    'reviews': [
                        {
                            'id': 'rev-1',
                            'shopId': 's-1',
                            'rating': 4,
                            'comment': 'Bien',
                            'createdAt': '2026-12-12T10:00:00Z',
                        }
                    ]
                },
            ),
            patch(
                'trust.views.fetch_my_reports',
                side_effect=ApiClientError('Timeout', status_code=504, code='GATEWAY_TIMEOUT'),
            ),
        ):
            partial_res = self.client.get('/trust/activity/')
        self.assertEqual(partial_res.status_code, 200)
        self.assertContains(partial_res, 'Boutique s-1')
        self.assertContains(partial_res, '4,0 / 5')
        self.assertContains(partial_res, 'met trop de temps')

    def test_merchant_reviews_authorization_summary_breakdown_and_ignores_shop_query_param(self):
        # Anonymous -> login
        self.assertRedirects(
            self.client.get('/merchant/reviews/'),
            '/login/?next=%2Fmerchant%2Freviews%2F',
            fetch_redirect_response=False,
        )

        # Customer / Admin rejected
        cust_client = Client()
        _login_session(cust_client, role='CUSTOMER')
        self.assertRedirects(cust_client.get('/merchant/reviews/'), '/', fetch_redirect_response=False)

        admin_client = Client()
        _login_session(admin_client, role='ADMIN')
        self.assertRedirects(admin_client.get('/merchant/reviews/'), '/trust/', fetch_redirect_response=False)

        # Pending merchant rejected after MS1 profile check
        pending_client = Client()
        _login_session(pending_client, role='MERCHANT', shop_id='shop-p', shop_status='PENDING')
        with patch(
            'core.decorators.api_request',
            return_value={'user': {'id': 'u-m', 'role': 'MERCHANT', 'shop': {'id': 'shop-p', 'status': 'PENDING'}}},
        ):
            self.assertRedirects(pending_client.get('/merchant/reviews/'), '/trust/', fetch_redirect_response=False)

        # Approved merchant allowed; ?shopId=other-shop MUST be ignored (shop_id=None passed)
        merchant_client = Client()
        _login_session(merchant_client, role='MERCHANT', shop_id='shop-own', shop_status='APPROVED')
        with patch(
            'trust.views.fetch_merchant_received_reviews',
            return_value={
                'shopId': 'shop-own',
                'reviews': [
                    {
                        'id': 'rev-1',
                        'rating': 5,
                        'comment': 'Top service',
                        'createdAt': '2026-12-13T14:00:00Z',
                        'displayName': 'Yasmine B.',
                    }
                ],
                'summary': {'shopId': 'shop-own', 'averageRating': 4.5, 'totalReviews': 2},
                'breakdown': [
                    {'stars': 5, 'count': 1},
                    {'stars': 4, 'count': 1},
                    {'stars': 3, 'count': 0},
                    {'stars': 2, 'count': 0},
                    {'stars': 1, 'count': 0},
                ],
            },
        ) as mock_fetch:
            ok_res = merchant_client.get('/merchant/reviews/', {'shopId': 'other-shop-99'})

        mock_fetch.assert_called_once_with(ok_res.wsgi_request, shop_id=None)
        self.assertEqual(ok_res.status_code, 200)
        self.assertContains(ok_res, 'shop-own')
        self.assertNotContains(ok_res, 'other-shop-99')
        self.assertContains(ok_res, '4,5 / 5')
        self.assertContains(ok_res, 'Top service')
        self.assertContains(ok_res, '5 étoiles')
        self.assertNotContains(ok_res, 'secret-jwt-access')

        # Upstream error handled honestly
        with patch(
            'trust.views.fetch_merchant_received_reviews',
            side_effect=ApiClientError('Boutique suspendue.', status_code=403, code='FORBIDDEN'),
        ):
            err_res = merchant_client.get('/merchant/reviews/')
        self.assertEqual(err_res.status_code, 200)
        self.assertContains(err_res, 'Boutique suspendue.')

        # Empty merchant reviews state
        with patch(
            'trust.views.fetch_merchant_received_reviews',
            return_value={
                'shopId': 'shop-own',
                'reviews': [],
                'summary': {'shopId': 'shop-own', 'averageRating': 0, 'totalReviews': 0},
                'breakdown': [],
            },
        ):
            empty_res = merchant_client.get('/merchant/reviews/')
        self.assertEqual(empty_res.status_code, 200)
        self.assertContains(empty_res, 'Aucun avis reçu pour le moment')

        # Rejected / Suspended merchant shop statuses denied by approved_merchant_required
        for bad_status in ('REJECTED', 'SUSPENDED'):
            with self.subTest(shop_status=bad_status):
                blocked_client = Client()
                _login_session(blocked_client, role='MERCHANT', shop_id='shop-b', shop_status=bad_status)
                with patch(
                    'core.decorators.api_request',
                    return_value={
                        'user': {'id': 'u-m', 'role': 'MERCHANT', 'shop': {'id': 'shop-b', 'status': bad_status}}
                    },
                ):
                    self.assertRedirects(
                        blocked_client.get('/merchant/reviews/'),
                        '/trust/',
                        fetch_redirect_response=False,
                    )

        # 401 session expiration clears session and redirects to login
        with patch(
            'trust.views.fetch_merchant_received_reviews',
            side_effect=ApiClientError('Session expirée.', status_code=401, code='UNAUTHORIZED'),
        ):
            expired_res = merchant_client.get('/merchant/reviews/')
        self.assertRedirects(
            expired_res,
            '/login/?next=%2Fmerchant%2Freviews%2F',
            fetch_redirect_response=False,
        )


class Step4AdditionalEdgeCaseTests(TestCase):
    def test_shop_reviews_page_1_next_link_and_invalid_eligibility_shop_id(self):
        with patch(
            'trust.views.fetch_shop_reviews',
            return_value={
                'reviews': [
                    {
                        'id': 'rev-p1',
                        'rating': 4,
                        'comment': 'Bon panier',
                        'createdAt': '2026-12-10T10:00:00Z',
                        'displayName': 'Amina B.',
                    }
                ],
                'summary': {'shopId': 's-1', 'averageRating': 4.0, 'totalReviews': 15},
                'pagination': {'page': 1, 'limit': 10, 'total': 15, 'totalPages': 2},
            },
        ):
            res = self.client.get('/trust/shops/s-1/reviews/')
        self.assertEqual(res.status_code, 200)
        self.assertContains(res, '?page=2')

        _login_session(self.client, role='CUSTOMER')
        with patch('trust.views.check_review_eligibility') as mock_elig:
            bad_res = self.client.get('/trust/shops/-bad-id/eligibility/')
            self.assertEqual(bad_res.status_code, 404)
            mock_elig.assert_not_called()

    def test_eligibility_renders_reservation_ids_api_error_and_validates_hidden_reservation(self):
        _login_session(self.client, role='CUSTOMER')
        with patch(
            'trust.views.check_review_eligibility',
            return_value={
                'shopId': 's-1',
                'hasPickedUp': True,
                'canReview': True,
                'canReport': True,
                'alreadyReported': False,
                'eligibleReservationIds': ['res-1', 'res-2'],
            },
        ):
            get_res = self.client.get('/trust/shops/s-1/eligibility/')
        self.assertEqual(get_res.status_code, 200)
        self.assertContains(get_res, 'res-1')
        self.assertContains(get_res, 'res-2')
        self.assertContains(get_res, 'Autorisé')

        # Upstream 503 on eligibility displays error clearly without faking eligibility
        with patch(
            'trust.views.check_review_eligibility',
            side_effect=ApiClientError('MS4 hors ligne', status_code=503, code='SERVICE_UNAVAILABLE'),
        ):
            down_res = self.client.get('/trust/shops/s-1/eligibility/')
        self.assertEqual(down_res.status_code, 200)
        self.assertContains(down_res, 'temporairement indisponible')
        self.assertNotContains(down_res, 'Publier mon avis')

        # Tampered reservationId not in eligibleReservationIds displays error and blocks submit_review
        with (
            patch(
                'trust.views.check_review_eligibility',
                return_value={
                    'shopId': 's-1',
                    'hasPickedUp': True,
                    'canReview': True,
                    'canReport': True,
                    'alreadyReported': False,
                    'eligibleReservationIds': ['res-1'],
                },
            ),
            patch('trust.views.submit_review') as mock_submit,
        ):
            bad_res_id = self.client.post(
                '/trust/shops/s-1/eligibility/',
                {'form_type': 'review', 'shopId': 's-1', 'reservationId': 'res-other', 'rating': '5'},
            )
            bad_rating = self.client.post(
                '/trust/shops/s-1/eligibility/',
                {'form_type': 'review', 'shopId': 's-1', 'reservationId': 'res-1', 'rating': '6'},
            )
        self.assertEqual(bad_res_id.status_code, 200)
        self.assertContains(bad_res_id, 'retraits éligibles')
        self.assertEqual(bad_rating.status_code, 200)
        self.assertContains(bad_rating, 'Note maximale : 5.')
        mock_submit.assert_not_called()

    def test_report_submission_csrf_json_no_photo_validation_and_tampered_shop_id(self):
        csrf_client = Client(enforce_csrf_checks=True)
        _login_session(csrf_client, role='CUSTOMER')
        with patch(
            'trust.views.check_review_eligibility',
            return_value={
                'shopId': 's-1',
                'hasPickedUp': True,
                'canReview': False,
                'canReport': True,
                'alreadyReported': False,
                'eligibleReservationIds': ['res-1'],
            },
        ):
            get_res = csrf_client.get('/trust/shops/s-1/eligibility/')
            no_csrf = csrf_client.post(
                '/trust/shops/s-1/eligibility/',
                {
                    'form_type': 'report',
                    'shopId': 's-1',
                    'reason': 'SHOP_CLOSED',
                    'description': 'Boutique fermée à 19h00.',
                },
            )
        self.assertEqual(no_csrf.status_code, 403)

        csrf_token = get_res.cookies['csrftoken'].value
        with (
            patch(
                'trust.views.check_review_eligibility',
                return_value={
                    'shopId': 's-1',
                    'hasPickedUp': True,
                    'canReview': False,
                    'canReport': True,
                    'alreadyReported': False,
                    'eligibleReservationIds': ['res-1'],
                },
            ),
            patch(
                'trust.views.submit_report',
                return_value={'report': {'id': 'rep-2'}, 'merchantAutoSuspended': False},
            ) as mock_report,
        ):
            ok_no_photo = csrf_client.post(
                '/trust/shops/s-1/eligibility/',
                {
                    'form_type': 'report',
                    'shopId': 's-1',
                    'reason': 'SHOP_CLOSED',
                    'description': 'Boutique fermée durant le créneau.',
                },
                HTTP_X_CSRFTOKEN=csrf_token,
            )
        self.assertRedirects(ok_no_photo, '/trust/activity/', fetch_redirect_response=False)
        self.assertIsNone(mock_report.call_args.kwargs['photo'])

        # Tampered shopId & short description rejected before submit_report
        _login_session(self.client, role='CUSTOMER')
        with (
            patch(
                'trust.views.check_review_eligibility',
                return_value={
                    'shopId': 's-1',
                    'hasPickedUp': True,
                    'canReview': False,
                    'canReport': True,
                    'alreadyReported': False,
                    'eligibleReservationIds': ['res-1'],
                },
            ),
            patch('trust.views.submit_report') as mock_report,
        ):
            tampered_res = self.client.post(
                '/trust/shops/s-1/eligibility/',
                {
                    'form_type': 'report',
                    'shopId': 'other-shop',
                    'reason': 'OTHER',
                    'description': 'Description suffisamment longue.',
                },
            )
            short_res = self.client.post(
                '/trust/shops/s-1/eligibility/',
                {
                    'form_type': 'report',
                    'shopId': 's-1',
                    'reason': 'OTHER',
                    'description': 'Court',
                },
            )
        self.assertEqual(tampered_res.status_code, 200)
        self.assertEqual(short_res.status_code, 200)
        self.assertContains(short_res, 'minimum 10 caractères')
        mock_report.assert_not_called()

    def test_my_activity_renders_report_labels_and_reviews_api_error(self):
        _login_session(self.client, role='CUSTOMER')
        with (
            patch(
                'trust.views.fetch_my_reviews',
                side_effect=ApiClientError('Erreur MS4 avis', status_code=503, code='SERVICE_UNAVAILABLE'),
            ),
            patch(
                'trust.views.fetch_my_reports',
                return_value={
                    'reports': [
                        {
                            'id': 'rep-1',
                            'shopId': 's-1',
                            'reason': 'EXPIRED_PRODUCT',
                            'description': 'Date dépassée constatée.',
                            'status': 'RESOLVED',
                            'resolutionNote': 'Boutique avertie.',
                            'photoUrl': '/api/reports/evidence/proof.jpg',
                            'createdAt': '2026-12-13T10:00:00Z',
                        }
                    ]
                },
            ),
        ):
            res = self.client.get('/trust/activity/')
        self.assertEqual(res.status_code, 200)
        self.assertContains(res, 'temporairement indisponible')
        self.assertContains(res, 'Produit périmé / DLC dépassée')
        self.assertContains(res, 'Résolu')
        self.assertContains(res, 'Boutique avertie.')
        self.assertContains(res, 'Preuve jointe')


class AdminConsoleAuthorizationAndCsrfTests(TestCase):
    def test_all_admin_routes_require_admin_role(self):
        get_routes = (
            '/admin/dashboard/',
            '/admin/merchants/',
            '/admin/merchants/shop-1/',
            '/admin/merchants/shop-1/documents/reg.pdf/',
            '/admin/offers/',
            '/admin/date-checks/',
            '/admin/reports/',
            '/admin/reports/evidence/proof.jpg/',
            '/admin/reviews/',
            '/admin/users/',
            '/admin/logs/',
        )
        post_routes = (
            '/admin/merchants/shop-1/approve/',
            '/admin/merchants/shop-1/reject/',
            '/admin/offers/offer-1/moderate/',
            '/admin/date-checks/dc-1/decide/',
            '/admin/reports/rep-1/resolve/',
            '/admin/reviews/rev-1/delete/',
            '/admin/accounts/u-1/suspend/',
            '/admin/accounts/u-1/reactivate/',
        )

        # Anonymous -> login
        for path in get_routes + post_routes:
            with self.subTest(anon_path=path):
                res = self.client.get(path) if path in get_routes else self.client.post(path)
                self.assertEqual(res.status_code, 302)
                self.assertIn('/login/?next=', res['Location'])

        # CUSTOMER & MERCHANT -> denied and redirected away cleanly
        for role, expected_target in (('CUSTOMER', '/'), ('MERCHANT', '/trust/')):
            client = Client()
            _login_session(client, role=role)
            for path in get_routes + post_routes:
                with self.subTest(role=role, path=path):
                    res = client.get(path) if path in get_routes else client.post(path)
                    self.assertRedirects(res, expected_target, fetch_redirect_response=False)

    def test_admin_post_actions_enforce_csrf_and_reject_invalid_ids_before_http(self):
        csrf_client = Client(enforce_csrf_checks=True)
        _login_session(csrf_client, role='ADMIN')

        for post_path in (
            '/admin/merchants/shop-1/approve/',
            '/admin/merchants/shop-1/reject/',
            '/admin/offers/offer-1/moderate/',
            '/admin/date-checks/dc-1/decide/',
            '/admin/reports/rep-1/resolve/',
            '/admin/reviews/rev-1/delete/',
            '/admin/accounts/u-1/suspend/',
            '/admin/accounts/u-1/reactivate/',
        ):
            with self.subTest(csrf_path=post_path):
                res = csrf_client.post(post_path, {})
                self.assertEqual(res.status_code, 403)

        _login_session(self.client, role='ADMIN')
        with (
            patch('trust.views.fetch_merchant_details') as mock_det,
            patch('trust.views.approve_merchant') as mock_app,
            patch('trust.views.moderate_offer') as mock_mod,
            patch('trust.views.decide_date_check') as mock_dec,
            patch('trust.views.resolve_report') as mock_rep,
            patch('trust.views.delete_admin_review') as mock_rev,
            patch('trust.views.suspend_account') as mock_susp,
            patch('trust.views.reactivate_account') as mock_react,
            patch('trust.views.fetch_merchant_document_binary') as mock_doc_bin,
            patch('trust.views.fetch_report_evidence_binary') as mock_rep_bin,
        ):
            self.assertEqual(self.client.get('/admin/merchants/-bad/').status_code, 404)
            self.assertEqual(self.client.post('/admin/merchants/-bad/approve/').status_code, 404)
            self.assertEqual(self.client.post('/admin/offers/-bad/moderate/').status_code, 404)
            self.assertEqual(self.client.post('/admin/date-checks/-bad/decide/').status_code, 404)
            self.assertEqual(self.client.post('/admin/reports/-bad/resolve/').status_code, 404)
            self.assertEqual(self.client.post('/admin/reviews/-bad/delete/').status_code, 404)
            self.assertEqual(self.client.post('/admin/accounts/-bad/suspend/').status_code, 404)
            self.assertEqual(self.client.post('/admin/accounts/-bad/reactivate/').status_code, 404)
            self.assertEqual(
                self.client.get('/admin/merchants/shop-1/documents/..evil.pdf/').status_code,
                404,
            )
            self.assertEqual(self.client.get('/admin/reports/evidence/..evil.png/').status_code, 404)

            for m in (
                mock_det,
                mock_app,
                mock_mod,
                mock_dec,
                mock_rep,
                mock_rev,
                mock_susp,
                mock_react,
                mock_doc_bin,
                mock_rep_bin,
            ):
                m.assert_not_called()


class AdminDashboardAndMerchantsTests(TestCase):
    def setUp(self):
        _login_session(self.client, role='ADMIN')

    def test_dashboard_success_error_and_401_redirect(self):
        with patch(
            'trust.views.fetch_admin_dashboard',
            return_value={
                'kpis': {
                    'pendingMerchants': 3,
                    'approvedMerchants': 8,
                    'suspendedMerchants': 1,
                    'openReports': 4,
                    'manualDateChecks': 2,
                    'totalReviews': 19,
                    'suspensionThreshold': 5,
                },
                'shopReportCounts': [{'shopId': 'shop-risk', 'distinctReportsCount': 4}],
                'recentLogs': [
                    {
                        'id': 'log-1',
                        'actorId': 'admin-1',
                        'actorRole': 'ADMIN',
                        'action': 'MERCHANT_APPROVED',
                        'targetType': 'SHOP',
                        'targetId': 'shop-1',
                        'reason': None,
                        'createdAt': '2026-12-14T10:00:00Z',
                    }
                ],
            },
        ):
            res = self.client.get('/admin/dashboard/')
        self.assertEqual(res.status_code, 200)
        self.assertContains(res, 'shop-risk')
        self.assertContains(res, 'MERCHANT_APPROVED')
        self.assertContains(res, '14 décembre 2026')
        self.assertNotContains(res, 'secret-jwt-access')

        with patch(
            'trust.views.fetch_admin_dashboard',
            side_effect=ApiClientError('Erreur amont', status_code=502, code='BAD_GATEWAY'),
        ):
            err_res = self.client.get('/admin/dashboard/')
        self.assertEqual(err_res.status_code, 200)
        self.assertContains(err_res, 'Réponse inattendue reçue du service MS4.')

        with patch(
            'trust.views.fetch_admin_dashboard',
            side_effect=ApiClientError('Expiré', status_code=401, code='UNAUTHORIZED'),
        ):
            unauth_res = self.client.get('/admin/dashboard/')
        self.assertRedirects(unauth_res, '/login/?next=%2Fadmin%2Fdashboard%2F', fetch_redirect_response=False)

    def test_merchants_list_detail_documents_approve_and_reject(self):
        with patch(
            'trust.views.fetch_admin_merchants',
            return_value={
                'merchants': [
                    {
                        'shopId': 'shop-p1',
                        'userId': 'u-p1',
                        'shopName': 'Boulangerie El Amal',
                        'status': 'PENDING',
                        'isSuspended': False,
                        'documentsCount': 3,
                        'distinctReportsCount': 1,
                        'suspensionThreshold': 5,
                        'createdAt': '2026-12-10T09:00:00Z',
                    }
                ],
                'pagination': {'page': 1, 'limit': 20, 'total': 1, 'totalPages': 1},
            },
        ) as mock_list:
            list_res = self.client.get('/admin/merchants/', {'status': 'pending'})
        mock_list.assert_called_once_with(list_res.wsgi_request, status='PENDING', page=1, limit=20)
        self.assertEqual(list_res.status_code, 200)
        self.assertContains(list_res, 'Boulangerie El Amal')

        with (
            patch(
                'trust.views.fetch_merchant_details',
                return_value={
                    'merchant': {
                        'shopId': 'shop-p1',
                        'userId': 'u-p1',
                        'shopName': 'Boulangerie El Amal',
                        'status': 'PENDING',
                        'distinctReportsCount': 0,
                        'suspensionThreshold': 5,
                        'createdAt': '2026-12-10T09:00:00Z',
                    },
                    'rating': {'shopId': 'shop-p1', 'averageRating': 0, 'totalReviews': 0},
                    'reports': [],
                    'sanctions': [],
                    'logs': [],
                },
            ),
            patch(
                'trust.views.fetch_merchant_documents',
                return_value={
                    'source': 'ms1',
                    'shopId': 'shop-p1',
                    'documents': [
                        {
                            'type': 'COMMERCIAL_REGISTER',
                            'filename': 'rc-123.pdf',
                            'originalName': 'Registre.pdf',
                        }
                    ],
                },
            ),
        ):
            det_res = self.client.get('/admin/merchants/shop-p1/')
        self.assertEqual(det_res.status_code, 200)
        self.assertContains(det_res, '/admin/merchants/shop-p1/documents/rc-123.pdf/')

        # Document binary streaming preserves bytes, content type, and nosniff
        with patch(
            'trust.views.fetch_merchant_document_binary',
            return_value=BinaryFileResponse(
                content=b'%PDF-1.4-mock',
                status_code=200,
                content_type='application/pdf',
                content_disposition='inline; filename="rc-123.pdf"',
                filename='rc-123.pdf',
            ),
        ):
            bin_res = self.client.get('/admin/merchants/shop-p1/documents/rc-123.pdf/')
        self.assertEqual(bin_res.status_code, 200)
        self.assertEqual(bin_res.content, b'%PDF-1.4-mock')
        self.assertEqual(bin_res['X-Content-Type-Options'], 'nosniff')

        with patch('trust.views.fetch_merchant_document_binary', side_effect=ApiClientError('Absent', status_code=404, code='NOT_FOUND')):
            self.assertEqual(self.client.get('/admin/merchants/shop-p1/documents/missing.pdf/').status_code, 404)

        # Approve merchant
        with patch('trust.views.approve_merchant', return_value={'merchant': {'shopId': 'shop-p1', 'status': 'APPROVED'}}) as mock_app:
            app_res = self.client.post('/admin/merchants/shop-p1/approve/')
        self.assertRedirects(app_res, '/admin/merchants/shop-p1/', fetch_redirect_response=False)
        mock_app.assert_called_once()

        # Reject validation (< 5 chars) blocks HTTP and re-renders form error
        with (
            patch(
                'trust.views.fetch_merchant_details',
                return_value={'merchant': {'shopId': 'shop-p1', 'userId': 'u-p1', 'status': 'PENDING'}},
            ),
            patch('trust.views.fetch_merchant_documents', return_value={'documents': []}),
            patch('trust.views.reject_merchant') as mock_rej,
        ):
            bad_rej = self.client.post('/admin/merchants/shop-p1/reject/', {'reason': 'abc'})
        self.assertEqual(bad_rej.status_code, 200)
        self.assertContains(bad_rej, 'au moins 5 caractères')
        mock_rej.assert_not_called()

        with patch('trust.views.reject_merchant', return_value={'merchant': {'shopId': 'shop-p1', 'status': 'REJECTED'}}) as mock_rej:
            ok_rej = self.client.post('/admin/merchants/shop-p1/reject/', {'reason': 'Documents illisibles.'})
        self.assertRedirects(ok_rej, '/admin/merchants/shop-p1/', fetch_redirect_response=False)
        mock_rej.assert_called_once()


class AdminOffersOcrReportsReviewsUsersLogsTests(TestCase):
    def setUp(self):
        _login_session(self.client, role='ADMIN')

    def test_offers_and_date_checks_distinguish_pending_expired_and_manual_review(self):
        with patch(
            'trust.views.fetch_admin_offers',
            return_value={
                'offers': [
                    {
                        'id': 'dc-pending',
                        'offerId': 'offer-pending',
                        'shopId': 's-1',
                        'title': 'Lot yaourts',
                        'typedDate': '2029-05-10',
                        'extractedDate': None,
                        'confidence': 0.5,
                        'result': 'PENDING',
                        'status': 'PENDING',
                    },
                    {
                        'id': 'dc-manual',
                        'offerId': 'offer-manual',
                        'shopId': 's-1',
                        'title': 'Jus frais',
                        'typedDate': '2029-06-01',
                        'extractedDate': '2029-06-02',
                        'confidence': 0.65,
                        'result': 'UNCERTAIN',
                        'status': 'MANUAL_REVIEW',
                    },
                    {
                        'id': 'dc-expired',
                        'offerId': 'offer-expired',
                        'shopId': 's-1',
                        'title': 'Produit expiré',
                        'typedDate': '2024-01-01',
                        'extractedDate': '2024-01-01',
                        'confidence': 0.95,
                        'result': 'EXPIRED_DATE',
                        'status': 'MANUAL_REVIEW',
                    },
                ],
                'pagination': {'page': 1, 'limit': 20, 'total': 3, 'totalPages': 1},
            },
        ):
            offers_res = self.client.get('/admin/offers/')
        self.assertEqual(offers_res.status_code, 200)
        self.assertContains(offers_res, 'Analyse OCR en cours')
        self.assertContains(offers_res, 'Date expirée : approbation bloquée')
        # APPROVE form exists only once (for offer-manual)
        self.assertEqual(offers_res.content.decode('utf-8').count('value="APPROVE"'), 1)

        with patch('trust.views.moderate_offer', return_value={'offer': {'status': 'REJECTED'}}) as mock_mod:
            mod_res = self.client.post(
                '/admin/offers/offer-manual/moderate/',
                {'action': 'REJECT', 'reason': 'Date douteuse'},
            )
        self.assertRedirects(mod_res, '/admin/offers/', fetch_redirect_response=False)
        mock_mod.assert_called_once()

        with patch(
            'trust.views.fetch_date_checks',
            return_value={
                'dateChecks': [
                    {
                        'id': 'dc-manual',
                        'offerId': 'offer-manual',
                        'shopId': 's-1',
                        'title': 'Jus frais',
                        'typedDate': '2029-06-01',
                        'extractedDate': '2029-06-02',
                        'rawOcrText': 'DLC 02/06/2029',
                        'confidence': 0.65,
                        'result': 'UNCERTAIN',
                        'status': 'MANUAL_REVIEW',
                        'photoUrl': 'https://untrusted.example/x.jpg',
                    }
                ],
                'pagination': {'page': 1, 'limit': 20, 'total': 1, 'totalPages': 1},
            },
        ):
            dc_res = self.client.get('/admin/date-checks/', {'status': 'manual'})
        self.assertEqual(dc_res.status_code, 200)
        self.assertContains(dc_res, 'DLC 02/06/2029')
        self.assertContains(dc_res, 'Image MS2 non fiable ou indisponible')
        self.assertNotContains(dc_res, 'untrusted.example')

        with (
            patch(
                'trust.views.decide_date_check',
                side_effect=ApiClientError('Date expirée.', status_code=409, code='CONFLICT'),
            ),
            patch(
                'trust.views.fetch_date_checks',
                return_value={'dateChecks': [], 'pagination': {'page': 1, 'limit': 20, 'total': 0, 'totalPages': 1}},
            ),
        ):
            dec_err = self.client.post(
                '/admin/date-checks/dc-expired/decide/',
                {'decision': 'APPROVE'},
                follow=True,
            )
        self.assertEqual(dec_err.status_code, 200)
        self.assertContains(dec_err, 'Date expirée.')

        with patch(
            'trust.views.decide_date_check',
            return_value={'dateCheck': {'id': 'dc-manual', 'status': 'APPROVED'}},
        ) as mock_dec:
            dec_ok = self.client.post(
                '/admin/date-checks/dc-manual/decide/',
                {'decision': 'APPROVE', 'note': 'Photo nette'},
            )
        self.assertRedirects(dec_ok, '/admin/date-checks/', fetch_redirect_response=False)
        mock_dec.assert_called_once()

    def test_offer_moderation_and_ocr_decision_contract_separation(self):
        decided_rows = [
            {
                'id': 'dc-approved',
                'offerId': 'offer-approved',
                'shopId': 's-1',
                'title': 'Offre déjà approuvée',
                'typedDate': '2029-06-10',
                'extractedDate': '2029-06-10',
                'confidence': 0.99,
                'result': 'MATCH',
                'status': 'APPROVED',
            },
            {
                'id': 'dc-rejected',
                'offerId': 'offer-rejected',
                'shopId': 's-1',
                'title': 'Offre déjà rejetée',
                'typedDate': '2029-06-10',
                'extractedDate': '2029-06-12',
                'confidence': 0.92,
                'result': 'MISMATCH',
                'status': 'REJECTED',
            },
            {
                'id': 'dc-auto',
                'offerId': 'offer-auto',
                'shopId': 's-1',
                'title': 'Offre décidée automatiquement',
                'typedDate': '2029-06-15',
                'extractedDate': '2029-06-15',
                'confidence': 0.98,
                'result': 'MATCH',
                'status': 'AUTO_DECIDED',
            },
        ]

        # Already-decided rows render zero APPROVE or REJECT actions and never expose HIDE/UNHIDE.
        with patch(
            'trust.views.fetch_admin_offers',
            return_value={
                'offers': decided_rows,
                'pagination': {'page': 1, 'limit': 20, 'total': 3, 'totalPages': 1},
            },
        ):
            offers_res = self.client.get('/admin/offers/')
        self.assertEqual(offers_res.status_code, 200)
        offers_html = offers_res.content.decode('utf-8')
        self.assertNotIn('value="APPROVE"', offers_html)
        self.assertNotIn('value="REJECT"', offers_html)
        self.assertNotIn('value="HIDE"', offers_html)
        self.assertNotIn('value="UNHIDE"', offers_html)

        with patch(
            'trust.views.fetch_date_checks',
            return_value={
                'dateChecks': [
                    {
                        'id': 'dc-pending',
                        'offerId': 'offer-pending',
                        'shopId': 's-1',
                        'title': 'Offre en attente OCR',
                        'typedDate': '2029-06-15',
                        'extractedDate': None,
                        'confidence': None,
                        'result': 'PENDING',
                        'status': 'PENDING',
                        'photoUrl': '/media/pending.jpg',
                    },
                    *decided_rows,
                ],
                'pagination': {'page': 1, 'limit': 20, 'total': 4, 'totalPages': 1},
            },
        ):
            dc_res = self.client.get('/admin/date-checks/', {'status': 'all'})
        self.assertEqual(dc_res.status_code, 200)
        dc_html = dc_res.content.decode('utf-8')
        self.assertContains(dc_res, 'Analyse OCR en cours')
        self.assertNotIn('value="APPROVE"', dc_html)
        # Only PENDING exposes REJECT (already-decided rows expose neither APPROVE nor REJECT)
        self.assertEqual(dc_html.count('value="REJECT"'), 1)
        self.assertNotIn('value="HIDE"', dc_html)
        self.assertNotIn('value="UNHIDE"', dc_html)

        # Unsupported general actions (HIDE / UNHIDE) and invalid OCR decisions never reach MS4.
        with (
            patch('trust.views.moderate_offer') as mock_mod,
            patch('trust.views.decide_date_check') as mock_dec,
            patch(
                'trust.views.fetch_admin_offers',
                return_value={'offers': [], 'pagination': {'page': 1, 'limit': 20, 'total': 0, 'totalPages': 1}},
            ),
            patch(
                'trust.views.fetch_date_checks',
                return_value={'dateChecks': [], 'pagination': {'page': 1, 'limit': 20, 'total': 0, 'totalPages': 1}},
            ),
        ):
            for unsupported in ('HIDE', 'UNHIDE', 'DELETE'):
                bad_mod = self.client.post(
                    '/admin/offers/offer-manual/moderate/',
                    {'action': unsupported},
                    follow=True,
                )
                self.assertEqual(bad_mod.status_code, 200)
                self.assertContains(bad_mod, 'Action invalide (APPROVE ou REJECT).')

                bad_dec = self.client.post(
                    '/admin/date-checks/dc-manual/decide/',
                    {'decision': unsupported},
                    follow=True,
                )
                self.assertEqual(bad_dec.status_code, 200)
                self.assertContains(bad_dec, 'Décision invalide (APPROVE ou REJECT).')

            mock_mod.assert_not_called()
            mock_dec.assert_not_called()

        # Separation: general offer moderation hits moderate_offer only; OCR check hits decide_date_check only.
        with (
            patch('trust.views.moderate_offer', return_value={'offer': {'status': 'APPROVED'}}) as mock_mod,
            patch('trust.views.decide_date_check') as mock_dec,
        ):
            ok_mod = self.client.post(
                '/admin/offers/offer-manual/moderate/',
                {'action': 'APPROVE', 'reason': 'Vérification conforme'},
            )
        self.assertRedirects(ok_mod, '/admin/offers/', fetch_redirect_response=False)
        mock_mod.assert_called_once_with(
            ok_mod.wsgi_request,
            'offer-manual',
            action='APPROVE',
            reason='Vérification conforme',
        )
        mock_dec.assert_not_called()

        with (
            patch('trust.views.decide_date_check', return_value={'dateCheck': {'status': 'REJECTED'}}) as mock_dec,
            patch('trust.views.moderate_offer') as mock_mod,
        ):
            ok_dec = self.client.post(
                '/admin/date-checks/dc-manual/decide/',
                {'decision': 'REJECT', 'note': 'DLC illisible'},
            )
        self.assertRedirects(ok_dec, '/admin/date-checks/', fetch_redirect_response=False)
        mock_dec.assert_called_once_with(
            ok_dec.wsgi_request,
            'dc-manual',
            decision='REJECT',
            note='DLC illisible',
        )
        mock_mod.assert_not_called()

        # Backend 409 Conflict (already-decided offer moderation) is surfaced honestly.
        with (
            patch(
                'trust.views.moderate_offer',
                side_effect=ApiClientError(
                    'Décision déjà enregistrée pour cette vérification (APPROVED).',
                    status_code=409,
                    code='CONFLICT',
                ),
            ),
            patch(
                'trust.views.fetch_admin_offers',
                return_value={'offers': [], 'pagination': {'page': 1, 'limit': 20, 'total': 0, 'totalPages': 1}},
            ),
        ):
            conflict_res = self.client.post(
                '/admin/offers/offer-approved/moderate/',
                {'action': 'REJECT', 'reason': 'Tentative tardive'},
                follow=True,
            )
        self.assertEqual(conflict_res.status_code, 200)
        self.assertContains(conflict_res, 'Décision déjà enregistrée')

    def test_reports_evidence_resolution_reviews_delete_and_users_moderation(self):
        with patch(
            'trust.views.fetch_admin_reports',
            return_value={
                'reports': [
                    {
                        'id': 'rep-1',
                        'shopId': 's-1',
                        'shopName': 'Boulangerie Test',
                        'shopStatus': 'APPROVED',
                        'reason': 'EXPIRED_PRODUCT',
                        'description': 'Produit périmé constaté.',
                        'status': 'OPEN',
                        'photoUrl': '/api/reports/evidence/ev-1.png',
                        'distinctReportsCount': 3,
                        'suspensionThreshold': 5,
                        'createdAt': '2026-12-13T12:00:00Z',
                    }
                ],
                'pagination': {'page': 1, 'limit': 20, 'total': 1, 'totalPages': 1},
            },
        ):
            rep_res = self.client.get('/admin/reports/', {'status': 'OPEN'})
        self.assertEqual(rep_res.status_code, 200)
        self.assertContains(rep_res, '/admin/reports/evidence/ev-1.png/')
        self.assertContains(rep_res, '3 / 5')

        with patch(
            'trust.views.fetch_report_evidence_binary',
            return_value=BinaryFileResponse(
                content=b'\x89PNG\r\n\x1a\npngdata',
                status_code=200,
                content_type='image/png',
                content_disposition='inline; filename="ev-1.png"',
                filename='ev-1.png',
            ),
        ):
            ev_res = self.client.get('/admin/reports/evidence/ev-1.png/')
        self.assertEqual(ev_res.status_code, 200)
        self.assertEqual(ev_res.content, b'\x89PNG\r\n\x1a\npngdata')
        self.assertEqual(ev_res['X-Content-Type-Options'], 'nosniff')

        with patch('trust.views.resolve_report', return_value={'report': {'id': 'rep-1', 'status': 'RESOLVED'}}) as mock_res:
            resolve_res = self.client.post(
                '/admin/reports/rep-1/resolve/',
                {'status': 'RESOLVED', 'resolutionNote': 'Avertissement envoyé.'},
            )
        self.assertRedirects(resolve_res, '/admin/reports/', fetch_redirect_response=False)
        mock_res.assert_called_once()

        # Reviews moderation
        with patch(
            'trust.views.fetch_admin_reviews',
            return_value={
                'reviews': [
                    {
                        'id': 'rev-1',
                        'shopId': 's-1',
                        'customerName': 'Karim',
                        'rating': 1,
                        'comment': 'Spam',
                        'createdAt': '2026-12-13T12:00:00Z',
                    }
                ],
                'pagination': {'page': 1, 'limit': 20, 'total': 1, 'totalPages': 1},
            },
        ):
            rev_list = self.client.get('/admin/reviews/')
        self.assertEqual(rev_list.status_code, 200)
        self.assertContains(rev_list, 'Spam')

        with patch(
            'trust.views.delete_admin_review',
            return_value={'deleted': True, 'reviewId': 'rev-1', 'summary': {'shopId': 's-1', 'averageRating': 4.5, 'totalReviews': 4}},
        ) as mock_del:
            del_res = self.client.post('/admin/reviews/rev-1/delete/', {'reason': 'Contenu abusif'})
        self.assertRedirects(del_res, '/admin/reviews/', fetch_redirect_response=False)
        mock_del.assert_called_once()

        # Users suspension and explicit targetType reactivation
        with patch(
            'trust.views.fetch_admin_users',
            return_value={
                'users': [
                    {
                        'userId': 'u-both',
                        'role': 'MERCHANT',
                        'shopId': 's-both',
                        'name': 'Shop Both',
                        'status': 'SUSPENDED',
                        'activeSanction': {'targetType': 'ACCOUNT', 'targetId': 'u-both', 'type': 'ACCOUNT_SUSPENSION'},
                    }
                ],
                'pagination': {'page': 1, 'limit': 20, 'total': 1, 'totalPages': 1},
            },
        ):
            users_res = self.client.get('/admin/users/')
        self.assertEqual(users_res.status_code, 200)
        self.assertContains(users_res, 'Réactiver (ACCOUNT)')

        with patch('trust.views.suspend_account', return_value={'alreadySuspended': False}) as mock_susp:
            susp_res = self.client.post(
                '/admin/accounts/u-1/suspend/',
                {'reason': 'Abus répétés', 'targetType': 'ACCOUNT'},
            )
        self.assertRedirects(susp_res, '/admin/users/', fetch_redirect_response=False)
        mock_susp.assert_called_once()

        with patch('trust.views.reactivate_account', return_value={'message': 'Compte réactivé.'}) as mock_react:
            react_res = self.client.post(
                '/admin/accounts/u-both/reactivate/',
                {'targetType': 'ACCOUNT'},
            )
        self.assertRedirects(react_res, '/admin/users/', fetch_redirect_response=False)
        mock_react.assert_called_once_with(react_res.wsgi_request, 'u-both', target_type='ACCOUNT')

    def test_audit_logs_filters_validation_and_pagination(self):
        # Invalid filter (from > to) blocks HTTP call and renders error
        with patch('trust.views.fetch_admin_logs') as mock_logs:
            bad_res = self.client.get('/admin/logs/', {'from': '2026-12-15', 'to': '2026-12-01'})
        self.assertEqual(bad_res.status_code, 200)
        self.assertContains(bad_res, 'postérieur')
        mock_logs.assert_not_called()

        with patch(
            'trust.views.fetch_admin_logs',
            return_value={
                'logs': [
                    {
                        'id': 'log-1',
                        'actorId': 'admin-1',
                        'actorRole': 'ADMIN',
                        'action': 'REPORT_RESOLVED',
                        'targetType': 'REPORT',
                        'targetId': 'rep-1',
                        'reason': 'Vérifié',
                        'createdAt': '2026-12-10T23:30:00Z',
                    }
                ],
                'pagination': {'page': 1, 'limit': 20, 'total': 45, 'totalPages': 3},
            },
        ) as mock_logs:
            ok_res = self.client.get('/admin/logs/', {'action': 'REPORT_RESOLVED', 'page': '1'})
        self.assertEqual(ok_res.status_code, 200)
        mock_logs.assert_called_once()
        self.assertContains(ok_res, 'REPORT_RESOLVED')
        self.assertContains(ok_res, '11 décembre 2026 à 00:30')
        self.assertContains(ok_res, 'action=REPORT_RESOLVED')
        self.assertContains(ok_res, 'page=2')


class Step6BSecurityHardeningTests(TestCase):
    def test_binary_proxies_enforce_mime_allowlists_attachment_fallback_and_nosniff(self):
        _login_session(self.client, role='ADMIN')

        # Merchant document: allowlisted PDF/image types can serve inline, ?download=1 forces attachment.
        for raw_mime, expected_mime in (
            ('APPLICATION/PDF; charset=binary', 'application/pdf'),
            ('IMAGE/JPEG', 'image/jpeg'),
            ('image/png', 'image/png'),
            ('image/webp', 'image/webp'),
        ):
            with self.subTest(doc_allowed_mime=raw_mime):
                with patch(
                    'trust.views.fetch_merchant_document_binary',
                    return_value=BinaryFileResponse(
                        content=b'binary-data',
                        status_code=200,
                        content_type=raw_mime.split(';', 1)[0].strip().lower(),
                        content_disposition='inline; filename="doc.bin"',
                        filename='doc.bin',
                    ),
                ):
                    inline_res = self.client.get('/admin/merchants/shop-1/documents/doc.bin/')
                    dl_res = self.client.get('/admin/merchants/shop-1/documents/doc.bin/?download=1')
                self.assertEqual(inline_res.status_code, 200)
                self.assertEqual(inline_res['Content-Type'], expected_mime)
                self.assertTrue(inline_res['Content-Disposition'].startswith('inline;'))
                self.assertEqual(inline_res['X-Content-Type-Options'], 'nosniff')
                self.assertEqual(dl_res['Content-Type'], expected_mime)
                self.assertTrue(dl_res['Content-Disposition'].startswith('attachment;'))
                self.assertEqual(dl_res['X-Content-Type-Options'], 'nosniff')

        # Merchant document: disallowed active MIME forces application/octet-stream + attachment even if upstream sent inline.
        for bad_mime in ('text/html; charset=utf-8', 'image/svg+xml', 'application/javascript', 'text/xml'):
            with self.subTest(doc_bad_mime=bad_mime):
                with patch(
                    'trust.views.fetch_merchant_document_binary',
                    return_value=BinaryFileResponse(
                        content=b'<svg onload=alert(1)>',
                        status_code=200,
                        content_type=bad_mime,
                        content_disposition='inline; filename="evil.svg"',
                        filename='evil.svg',
                    ),
                ):
                    res = self.client.get('/admin/merchants/shop-1/documents/evil.svg/')
                self.assertEqual(res.status_code, 200)
                self.assertEqual(res['Content-Type'], 'application/octet-stream')
                self.assertTrue(res['Content-Disposition'].startswith('attachment;'))
                self.assertEqual(res['X-Content-Type-Options'], 'nosniff')

        # Report evidence: only raster images serve inline; PDF/HTML/SVG force application/octet-stream + attachment.
        for bad_ev_mime in ('application/pdf', 'text/html', 'image/svg+xml'):
            with self.subTest(evidence_bad_mime=bad_ev_mime):
                with patch(
                    'trust.views.fetch_report_evidence_binary',
                    return_value=BinaryFileResponse(
                        content=b'<html>xss</html>',
                        status_code=200,
                        content_type=bad_ev_mime,
                        content_disposition='inline; filename="proof.html"',
                        filename='proof.html',
                    ),
                ):
                    res = self.client.get('/admin/reports/evidence/proof.html/')
                self.assertEqual(res.status_code, 200)
                self.assertEqual(res['Content-Type'], 'application/octet-stream')
                self.assertTrue(res['Content-Disposition'].startswith('attachment;'))
                self.assertEqual(res['X-Content-Type-Options'], 'nosniff')

        # Binary error responses (403, 502) also include X-Content-Type-Options: nosniff.
        for err_status, err_code in ((403, 'FORBIDDEN'), (502, 'BAD_GATEWAY')):
            with self.subTest(err_status=err_status):
                with patch(
                    'trust.views.fetch_merchant_document_binary',
                    side_effect=ApiClientError('Refusé', status_code=err_status, code=err_code),
                ):
                    doc_err = self.client.get('/admin/merchants/shop-1/documents/rc.pdf/')
                with patch(
                    'trust.views.fetch_report_evidence_binary',
                    side_effect=ApiClientError('Erreur', status_code=err_status, code=err_code),
                ):
                    ev_err = self.client.get('/admin/reports/evidence/ev.png/')
                self.assertEqual(doc_err.status_code, err_status)
                self.assertEqual(doc_err['X-Content-Type-Options'], 'nosniff')
                self.assertEqual(ev_err.status_code, err_status)
                self.assertEqual(ev_err['X-Content-Type-Options'], 'nosniff')

    def test_malformed_upstream_ids_and_out_of_range_percentages_fail_safely(self):
        # Customer my_activity with malformed shopId does not raise NoReverseMatch.
        _login_session(self.client, role='CUSTOMER')
        with (
            patch(
                'trust.views.fetch_my_reviews',
                return_value={
                    'reviews': [
                        {'id': 'rev-1', 'shopId': '../bad/shop', 'rating': 4, 'comment': 'Avis test'},
                        {'id': 'rev-2', 'shopId': '', 'rating': 5, 'comment': 'Sans boutique'},
                    ]
                },
            ),
            patch('trust.views.fetch_my_reports', return_value={'reports': []}),
        ):
            act_res = self.client.get('/trust/activity/')
        self.assertEqual(act_res.status_code, 200)
        self.assertContains(act_res, 'Boutique inconnue')

        # Merchant breakdown percentage > 100 or < 0 is clamped to 0..100.
        _login_session(self.client, role='MERCHANT', shop_id='s-1', shop_status='APPROVED')
        with patch(
            'trust.views.fetch_merchant_received_reviews',
            return_value={
                'shopId': 's-1',
                'reviews': [],
                'summary': {'shopId': 's-1', 'averageRating': 4.0, 'totalReviews': 2},
                'breakdown': [
                    {'stars': 5, 'count': 999},
                    {'stars': 1, 'count': -5},
                ],
            },
        ):
            m_res = self.client.get('/merchant/reviews/')
        self.assertEqual(m_res.status_code, 200)
        self.assertContains(m_res, 'aria-valuenow="100"')
        self.assertContains(m_res, 'aria-valuenow="0"')

        # Admin views handle malformed/empty IDs without NoReverseMatch and omit unsafe links/forms.
        _login_session(self.client, role='ADMIN')
        with patch(
            'trust.views.fetch_admin_dashboard',
            return_value={
                'kpis': {},
                'shopReportCounts': [{'shopId': '../bad', 'distinctReportsCount': 3}],
                'recentLogs': [],
            },
        ):
            self.assertEqual(self.client.get('/admin/dashboard/').status_code, 200)

        with patch(
            'trust.views.fetch_admin_merchants',
            return_value={'merchants': [{'shopId': '', 'userId': 'u-1', 'shopName': 'Corrompue', 'status': 'PENDING'}]},
        ):
            merch_res = self.client.get('/admin/merchants/')
        self.assertEqual(merch_res.status_code, 200)
        self.assertContains(merch_res, 'Identifiant invalide')

        with patch(
            'trust.views.fetch_admin_offers',
            return_value={'offers': [{'id': 'dc-1', 'offerId': 'bad/offer', 'shopId': 's-1', 'status': 'MANUAL_REVIEW', 'typedDate': '2029-06-01'}]},
        ):
            offers_res = self.client.get('/admin/offers/')
        self.assertEqual(offers_res.status_code, 200)
        self.assertNotContains(offers_res, '/moderate/')

        with patch(
            'trust.views.fetch_date_checks',
            return_value={'dateChecks': [{'id': 'bad/dc', 'offerId': 'offer-1', 'shopId': 's-1', 'status': 'MANUAL_REVIEW', 'typedDate': '2029-06-01'}]},
        ):
            dc_res = self.client.get('/admin/date-checks/')
        self.assertEqual(dc_res.status_code, 200)
        self.assertNotContains(dc_res, '/decide/')

        with patch(
            'trust.views.fetch_admin_reports',
            return_value={
                'reports': [
                    {
                        'id': 'bad/rep',
                        'shopId': '../bad-shop',
                        'shopName': 'Bad Shop',
                        'status': 'OPEN',
                        'reason': 'OTHER',
                        'description': 'Signalement avec identifiants corrompus.',
                    }
                ]
            },
        ):
            rep_res = self.client.get('/admin/reports/')
        self.assertEqual(rep_res.status_code, 200)
        self.assertNotContains(rep_res, '/resolve/')

        with patch(
            'trust.views.fetch_admin_reviews',
            return_value={'reviews': [{'id': 'bad/rev', 'shopId': 's-1', 'rating': 2, 'comment': 'Test'}]},
        ):
            rev_res = self.client.get('/admin/reviews/')
        self.assertEqual(rev_res.status_code, 200)
        self.assertNotContains(rev_res, '/delete/')

        with patch(
            'trust.views.fetch_admin_users',
            return_value={'users': [{'userId': 'bad/user', 'role': 'CUSTOMER', 'status': 'ACTIVE'}]},
        ):
            usr_res = self.client.get('/admin/users/')
        self.assertEqual(usr_res.status_code, 200)
        self.assertContains(usr_res, 'Cible invalide')
        self.assertNotContains(usr_res, '/suspend/')

    def test_expired_session_on_post_never_redirects_to_post_only_url(self):
        unauth_exc = ApiClientError('Expiré', status_code=401, code='UNAUTHORIZED')

        _login_session(self.client, role='CUSTOMER')
        with (
            patch(
                'trust.views.check_review_eligibility',
                return_value={'hasPickedUp': True, 'canReview': True, 'canReport': False, 'eligibleReservationIds': ['res-1']},
            ),
            patch('trust.views.submit_review', side_effect=unauth_exc),
        ):
            cust_res = self.client.post(
                '/trust/shops/s-1/eligibility/',
                {'form_type': 'review', 'shopId': 's-1', 'reservationId': 'res-1', 'rating': '5'},
            )
        self.assertRedirects(
            cust_res,
            '/login/?next=%2Ftrust%2Fshops%2Fs-1%2Feligibility%2F',
            fetch_redirect_response=False,
        )

        post_cases = (
            (
                'trust.views.approve_merchant',
                '/admin/merchants/shop-1/approve/',
                {},
                '/login/?next=%2Fadmin%2Fmerchants%2Fshop-1%2F',
            ),
            (
                'trust.views.reject_merchant',
                '/admin/merchants/shop-1/reject/',
                {'reason': 'Motif valide >= 5 chars'},
                '/login/?next=%2Fadmin%2Fmerchants%2Fshop-1%2F',
            ),
            (
                'trust.views.moderate_offer',
                '/admin/offers/offer-1/moderate/',
                {'action': 'REJECT', 'next': '/admin/offers/offer-1/moderate/'},
                '/login/?next=%2Fadmin%2Foffers%2F',
            ),
            (
                'trust.views.decide_date_check',
                '/admin/date-checks/dc-1/decide/',
                {'decision': 'REJECT', 'next': 'https://evil.example/phish'},
                '/login/?next=%2Fadmin%2Fdate-checks%2F',
            ),
            (
                'trust.views.resolve_report',
                '/admin/reports/rep-1/resolve/',
                {'status': 'RESOLVED', 'next': '/admin/reports/?status=OPEN'},
                '/login/?next=%2Fadmin%2Freports%2F%3Fstatus%3DOPEN',
            ),
            (
                'trust.views.delete_admin_review',
                '/admin/reviews/rev-1/delete/',
                {'reason': 'Spam', 'next': '/admin/reviews/'},
                '/login/?next=%2Fadmin%2Freviews%2F',
            ),
            (
                'trust.views.suspend_account',
                '/admin/accounts/u-1/suspend/',
                {'reason': 'Motif suspension', 'targetType': 'ACCOUNT'},
                '/login/?next=%2Fadmin%2Fusers%2F',
            ),
            (
                'trust.views.reactivate_account',
                '/admin/accounts/u-1/reactivate/',
                {'targetType': 'ACCOUNT'},
                '/login/?next=%2Fadmin%2Fusers%2F',
            ),
        )
        for patch_target, url, payload, expected_redirect in post_cases:
            with self.subTest(url=url):
                _login_session(self.client, role='ADMIN')
                with patch(patch_target, side_effect=unauth_exc):
                    res = self.client.post(url, payload)
                self.assertRedirects(res, expected_redirect, fetch_redirect_response=False)

    def test_error_message_truncation_control_char_stripping_and_noreferrer_links(self):
        _login_session(self.client, role='ADMIN')
        noisy_message = 'Erreur\r\namont\t\x00' + ('X' * 350)
        with patch(
            'trust.views.fetch_admin_dashboard',
            side_effect=ApiClientError(noisy_message, status_code=400, code='BAD_REQUEST'),
        ):
            dash_res = self.client.get('/admin/dashboard/')
        self.assertEqual(dash_res.status_code, 200)
        html = dash_res.content.decode('utf-8')
        self.assertIn('Erreur amont', html)
        self.assertNotIn('\x00', html)
        self.assertNotIn('X' * 320, html)
        self.assertIn('…', html)

        with (
            patch(
                'trust.views.fetch_merchant_details',
                return_value={'merchant': {'shopId': 'shop-1', 'userId': 'u-1', 'status': 'PENDING'}},
            ),
            patch(
                'trust.views.fetch_merchant_documents',
                return_value={'documents': [{'type': 'RC', 'filename': 'rc.pdf', 'originalName': 'rc.pdf'}]},
            ),
        ):
            det_res = self.client.get('/admin/merchants/shop-1/')
        self.assertContains(det_res, 'rel="noopener noreferrer"')

        with patch(
            'trust.views.fetch_admin_reports',
            return_value={
                'reports': [
                    {
                        'id': 'rep-1',
                        'shopId': 'shop-1',
                        'reason': 'OTHER',
                        'description': 'Preuve jointe',
                        'status': 'OPEN',
                        'photoUrl': '/api/reports/evidence/ev.png',
                    }
                ]
            },
        ):
            rep_res = self.client.get('/admin/reports/')
        self.assertContains(rep_res, 'rel="noopener noreferrer"')




