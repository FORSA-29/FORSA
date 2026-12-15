"""Focused tests for FORSA MS4 foundation: routing, core API client, decorators, and redirects."""

from __future__ import annotations

from unittest.mock import MagicMock, patch

from django.contrib.messages.storage.fallback import FallbackStorage
from django.http import HttpResponse
from django.test import RequestFactory, SimpleTestCase, TestCase

from core.api_client import (
    SESSION_ACCESS_TOKEN,
    SESSION_REFRESH_TOKEN,
    SESSION_USER,
    ApiClientError,
    api_raw_request,
    api_request,
    refresh_access_token,
    set_session_auth,
)
from core.context_processors import forsa_context
from core.decorators import (
    approved_merchant_required,
    forsa_login_required,
    get_safe_redirect_url,
    role_required,
)


def _attach_session_and_messages(request):
    from django.contrib.sessions.backends.db import SessionStore

    request.session = SessionStore()
    request.session.create()
    request._messages = FallbackStorage(request)
    return request


class FoundationRoutingTests(TestCase):
    def test_root_health_trust_and_login_respond_successfully(self):
        home_res = self.client.get('/')
        self.assertEqual(home_res.status_code, 200)
        self.assertContains(home_res, 'Module MS4')
        self.assertNotContains(home_res, '/offers/')
        self.assertNotContains(home_res, '/reservations/')
        self.assertNotContains(home_res, '/notifications/')

        health_res = self.client.get('/health/')
        self.assertEqual(health_res.status_code, 200)
        self.assertEqual(
            health_res.json(),
            {'status': 'UP', 'service': 'forsa-django-frontend'},
        )

        self.assertEqual(self.client.get('/trust/').status_code, 200)
        self.assertEqual(self.client.get('/login/').status_code, 200)

    def test_inactive_non_ms4_routes_return_404(self):
        for path in ('/offers/', '/reservations/', '/notifications/', '/location/set/'):
            with self.subTest(path=path):
                self.assertEqual(self.client.get(path).status_code, 404)

    def test_authenticated_navbar_renders_without_catalogue_or_broken_logout_links(self):
        session = self.client.session
        session[SESSION_ACCESS_TOKEN] = 'access-123'
        session[SESSION_REFRESH_TOKEN] = 'refresh-123'
        session[SESSION_USER] = {
            'id': 'u-1',
            'email': 'admin@forsa.dz',
            'fullName': 'Modérateur MS4',
            'role': 'ADMIN',
        }
        session.save()

        res = self.client.get('/')
        self.assertEqual(res.status_code, 200)
        self.assertContains(res, 'Modérateur MS4')
        self.assertContains(res, 'ADMIN')
        self.assertContains(res, 'Déconnexion')


class ContextProcessorTests(TestCase):
    def setUp(self):
        self.factory = RequestFactory()

    def test_context_excludes_location_and_reflects_active_area(self):
        req = _attach_session_and_messages(self.factory.get('/admin/dashboard/'))
        set_session_auth(
            req,
            'access-1',
            'refresh-1',
            {'id': 'a-1', 'role': 'ADMIN', 'email': 'admin@forsa.dz'},
        )
        ctx = forsa_context(req)
        self.assertNotIn('user_location', ctx)
        self.assertTrue(ctx['is_authenticated'])
        self.assertEqual(ctx['current_role'], 'ADMIN')
        self.assertEqual(ctx['active_area'], 'admin')


class SafeRedirectValidationTests(SimpleTestCase):
    def setUp(self):
        self.factory = RequestFactory()

    def test_allows_local_paths_and_rejects_external_or_scheme_urls(self):
        req = self.factory.get('/', HTTP_HOST='localhost:8000')
        self.assertEqual(
            get_safe_redirect_url(req, '/trust/?tab=reports', default='/'),
            '/trust/?tab=reports',
        )
        for unsafe in (
            None,
            '',
            '   ',
            'https://evil.example/phish',
            'http://evil.example/login',
            '//evil.example/path',
            'javascript:alert(1)',
        ):
            with self.subTest(unsafe=unsafe):
                self.assertEqual(
                    get_safe_redirect_url(req, unsafe, default='/trust/'),
                    '/trust/',
                )


class DecoratorTests(TestCase):
    def setUp(self):
        self.factory = RequestFactory()

    def test_login_required_redirects_when_unauthenticated_and_allows_authenticated(self):
        @forsa_login_required
        def protected(_request):
            return HttpResponse('ok')

        anon_req = _attach_session_and_messages(self.factory.get('/trust/?page=2'))
        anon_res = protected(anon_req)
        self.assertEqual(anon_res.status_code, 302)
        self.assertEqual(anon_res.url, '/login/?next=%2Ftrust%2F%3Fpage%3D2')

        auth_req = _attach_session_and_messages(self.factory.get('/trust/'))
        set_session_auth(
            auth_req,
            'access-token',
            'refresh-token',
            {'id': 'u-1', 'role': 'CUSTOMER'},
        )
        auth_res = protected(auth_req)
        self.assertEqual(auth_res.status_code, 200)
        self.assertEqual(auth_res.content, b'ok')

    def test_login_required_attempts_refresh_when_only_refresh_token_present(self):
        @forsa_login_required
        def protected(_request):
            return HttpResponse('refreshed')

        req = _attach_session_and_messages(self.factory.get('/trust/'))
        req.session[SESSION_REFRESH_TOKEN] = 'refresh-only'
        req.session[SESSION_USER] = {'id': 'u-1', 'role': 'CUSTOMER'}

        with patch('core.decorators.refresh_access_token', return_value='new-access') as mock_refresh:
            res = protected(req)

        mock_refresh.assert_called_once_with(req)
        self.assertEqual(res.status_code, 200)

    def test_role_required_redirects_mismatched_roles_safely(self):
        @role_required('ADMIN')
        def admin_only(_request):
            return HttpResponse('admin-ok')

        customer_req = _attach_session_and_messages(self.factory.get('/admin/'))
        set_session_auth(customer_req, 't', 'r', {'id': 'c-1', 'role': 'CUSTOMER'})
        res_customer = admin_only(customer_req)
        self.assertEqual(res_customer.status_code, 302)
        self.assertEqual(res_customer.url, '/')

        merchant_req = _attach_session_and_messages(self.factory.get('/admin/'))
        set_session_auth(merchant_req, 't', 'r', {'id': 'm-1', 'role': 'MERCHANT'})
        res_merchant = admin_only(merchant_req)
        self.assertEqual(res_merchant.status_code, 302)
        self.assertEqual(res_merchant.url, '/trust/')

        admin_req = _attach_session_and_messages(self.factory.get('/admin/'))
        set_session_auth(admin_req, 't', 'r', {'id': 'a-1', 'role': 'ADMIN'})
        res_admin = admin_only(admin_req)
        self.assertEqual(res_admin.status_code, 200)

    def test_approved_merchant_required_checks_shop_status_and_refreshes_profile(self):
        @approved_merchant_required
        def merchant_reviews(_request):
            return HttpResponse('merchant-ok')

        pending_req = _attach_session_and_messages(self.factory.get('/merchant/reviews/'))
        set_session_auth(
            pending_req,
            't',
            'r',
            {'id': 'm-1', 'role': 'MERCHANT', 'shop': {'id': 's-1', 'status': 'PENDING'}},
        )
        with patch(
            'core.decorators.api_request',
            return_value={'user': {'id': 'm-1', 'role': 'MERCHANT', 'shop': {'id': 's-1', 'status': 'PENDING'}}},
        ):
            blocked = merchant_reviews(pending_req)
        self.assertEqual(blocked.status_code, 302)
        self.assertEqual(blocked.url, '/trust/')

        with patch(
            'core.decorators.api_request',
            return_value={'user': {'id': 'm-1', 'role': 'MERCHANT', 'shop': {'id': 's-1', 'status': 'APPROVED'}}},
        ):
            allowed = merchant_reviews(pending_req)
        self.assertEqual(allowed.status_code, 200)
        self.assertEqual(pending_req.session[SESSION_USER]['shopStatus'], 'APPROVED')


class ApiClientTests(TestCase):
    def setUp(self):
        self.factory = RequestFactory()

    def test_api_request_sends_bearer_token_and_refreshes_once_on_401(self):
        req = _attach_session_and_messages(self.factory.get('/trust/'))
        set_session_auth(req, 'expired-access', 'valid-refresh', {'id': 'u-1', 'role': 'ADMIN'})

        first_resp = MagicMock(status_code=401, ok=False, content=b'{"error": {"message": "Expired"}}')
        refresh_resp = MagicMock(status_code=200, ok=True)
        refresh_resp.json.return_value = {
            'accessToken': 'fresh-access',
            'refreshToken': 'rotated-refresh',
        }
        retry_resp = MagicMock(status_code=200, ok=True, content=b'{"ok": true}')
        retry_resp.json.return_value = {'ok': True}

        with (
            patch('core.api_client.requests.request', side_effect=[first_resp, retry_resp]) as mock_req,
            patch('core.api_client.requests.post', return_value=refresh_resp) as mock_post,
        ):
            result = api_request('ms4', 'GET', '/api/admin/dashboard', request=req)

        self.assertEqual(result, {'ok': True})
        mock_post.assert_called_once()
        self.assertEqual(mock_req.call_count, 2)
        self.assertEqual(
            mock_req.call_args_list[0].kwargs['headers']['Authorization'],
            'Bearer expired-access',
        )
        self.assertEqual(
            mock_req.call_args_list[1].kwargs['headers']['Authorization'],
            'Bearer fresh-access',
        )
        self.assertEqual(req.session[SESSION_ACCESS_TOKEN], 'fresh-access')
        self.assertEqual(req.session[SESSION_REFRESH_TOKEN], 'rotated-refresh')

    def test_refresh_access_token_clears_session_when_rejected(self):
        req = _attach_session_and_messages(self.factory.get('/trust/'))
        set_session_auth(req, 'old-access', 'bad-refresh', {'id': 'u-1', 'role': 'ADMIN'})

        bad_refresh = MagicMock(status_code=401, ok=False)
        with patch('core.api_client.requests.post', return_value=bad_refresh):
            token = refresh_access_token(req)

        self.assertIsNone(token)
        self.assertNotIn(SESSION_ACCESS_TOKEN, req.session)
        self.assertNotIn(SESSION_REFRESH_TOKEN, req.session)
        self.assertNotIn(SESSION_USER, req.session)

    def test_api_raw_request_returns_binary_response_and_handles_401_refresh_and_errors(self):
        req = _attach_session_and_messages(self.factory.get('/admin/evidence/'))
        set_session_auth(req, 'old-access', 'valid-refresh', {'id': 'a-1', 'role': 'ADMIN'})

        first_resp = MagicMock(status_code=401, ok=False)
        refresh_resp = MagicMock(status_code=200, ok=True)
        refresh_resp.json.return_value = {'accessToken': 'new-access', 'refreshToken': 'new-refresh'}
        binary_resp = MagicMock(status_code=200, ok=True, content=b'%PDF-1.4-mock')

        with (
            patch('core.api_client.requests.request', side_effect=[first_resp, binary_resp]),
            patch('core.api_client.requests.post', return_value=refresh_resp),
        ):
            raw = api_raw_request('ms4', 'GET', '/api/reports/evidence/proof.jpg', request=req)

        self.assertEqual(raw.content, b'%PDF-1.4-mock')

        forbidden = MagicMock(status_code=403, ok=False)
        forbidden.json.return_value = {'error': {'code': 'FORBIDDEN', 'message': 'Accès refusé.'}}
        with patch('core.api_client.requests.request', return_value=forbidden):
            with self.assertRaises(ApiClientError) as ctx:
                api_raw_request('ms4', 'GET', '/api/reports/evidence/proof.jpg', request=req)

        self.assertEqual(ctx.exception.status_code, 403)
        self.assertEqual(ctx.exception.code, 'FORBIDDEN')
        self.assertEqual(ctx.exception.message, 'Accès refusé.')
