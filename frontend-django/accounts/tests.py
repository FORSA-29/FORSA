"""Focused tests for MS1-backed authentication in FORSA accounts app."""

from __future__ import annotations

from unittest.mock import MagicMock, patch

from django.test import Client, SimpleTestCase, TestCase

from accounts.forms import LoginForm
from accounts.services import login_with_ms1
from core.api_client import (
    SESSION_ACCESS_TOKEN,
    SESSION_REFRESH_TOKEN,
    SESSION_USER,
    ApiClientError,
)


def _ms1_login_payload(
    *,
    role: str = 'CUSTOMER',
    status: str = 'ACTIVE',
    shop_id: str | None = None,
    shop_status: str | None = None,
    access_token: str = 'jwt-access-token',
    refresh_token: str = 'r' * 80,
):
    user = {
        'id': 'user-123',
        'email': 'user@forsa.dz',
        'fullName': 'Test User',
        'phone': '+213550000000',
        'role': role,
        'status': status,
        'phoneVerified': True,
        'emailVerified': False,
    }
    if shop_id is not None:
        user['shopId'] = shop_id
    if shop_status is not None:
        user['shopStatus'] = shop_status
    return {
        'user': user,
        'accessToken': access_token,
        'refreshToken': refresh_token,
    }


class LoginFormTests(SimpleTestCase):
    def test_valid_and_invalid_login_forms(self):
        valid = LoginForm(data={'email': 'user@forsa.dz', 'password': 'secret-password'})
        self.assertTrue(valid.is_valid())
        self.assertNotIn('role', valid.fields)

        bad_email = LoginForm(data={'email': 'not-an-email', 'password': 'secret-password'})
        self.assertFalse(bad_email.is_valid())
        self.assertIn('email', bad_email.errors)

        empty_password = LoginForm(data={'email': 'user@forsa.dz', 'password': ''})
        self.assertFalse(empty_password.is_valid())
        self.assertIn('password', empty_password.errors)


class LoginServiceValidationTests(SimpleTestCase):
    def test_login_with_ms1_calls_unauthenticated_endpoint(self):
        with patch(
            'accounts.services.api_request',
            return_value=_ms1_login_payload(role='CUSTOMER', status='ACTIVE'),
        ) as mock_api:
            result = login_with_ms1('  user@forsa.dz  ', 'password123')

        self.assertEqual(result.access_token, 'jwt-access-token')
        self.assertEqual(result.user['role'], 'CUSTOMER')
        mock_api.assert_called_once_with(
            'ms1',
            'POST',
            '/api/auth/login',
            request=None,
            json_data={'email': 'user@forsa.dz', 'password': 'password123'},
        )

    def test_rejects_suspended_deleted_missing_and_unknown_statuses(self):
        for bad_status in ('SUSPENDED', 'DELETED'):
            with self.subTest(status=bad_status):
                with patch(
                    'accounts.services.api_request',
                    return_value=_ms1_login_payload(status=bad_status),
                ):
                    with self.assertRaises(ApiClientError) as ctx:
                        login_with_ms1('user@forsa.dz', 'password123')
                self.assertEqual(ctx.exception.status_code, 403)
                self.assertEqual(ctx.exception.code, 'FORBIDDEN')

        for invalid_status in ('', None, 'PENDING', 'UNKNOWN'):
            with self.subTest(status=invalid_status):
                with patch(
                    'accounts.services.api_request',
                    return_value=_ms1_login_payload(status=invalid_status),  # type: ignore[arg-type]
                ):
                    with self.assertRaises(ApiClientError) as ctx:
                        login_with_ms1('user@forsa.dz', 'password123')
                self.assertEqual(ctx.exception.status_code, 502)
                self.assertEqual(ctx.exception.code, 'BAD_GATEWAY')

    def test_rejects_malformed_responses_and_unsupported_roles(self):
        malformed_payloads = (
            None,
            [],
            {},
            {'accessToken': '', 'refreshToken': 'r' * 80, 'user': _ms1_login_payload()['user']},
            {'accessToken': 'tok', 'refreshToken': '   ', 'user': _ms1_login_payload()['user']},
            {'accessToken': 'tok', 'refreshToken': 'r' * 80, 'user': None},
            {'accessToken': 'tok', 'refreshToken': 'r' * 80, 'user': {'id': '', 'email': 'a@b.dz', 'role': 'CUSTOMER', 'status': 'ACTIVE'}},
            _ms1_login_payload(role='SUPERADMIN'),
            _ms1_login_payload(role=''),
        )
        for payload in malformed_payloads:
            with self.subTest(payload=payload):
                with patch('accounts.services.api_request', return_value=payload):
                    with self.assertRaises(ApiClientError) as ctx:
                        login_with_ms1('user@forsa.dz', 'password123')
                self.assertEqual(ctx.exception.code, 'BAD_GATEWAY')


class LoginAndAdminLoginViewTests(TestCase):
    def test_standard_login_routes_each_role_and_rotates_session_key(self):
        cases = (
            ('CUSTOMER', '/', None, None),
            ('MERCHANT', '/trust/', 'shop-1', 'APPROVED'),
            ('ADMIN', '/trust/', None, None),
        )
        for role, expected_url, shop_id, shop_status in cases:
            with self.subTest(role=role):
                client = Client()
                # Force an existing pre-login session cookie/key to confirm rotation
                client.get('/login/')
                pre_login_key = client.session.session_key

                payload = _ms1_login_payload(
                    role=role,
                    status='ACTIVE',
                    shop_id=shop_id,
                    shop_status=shop_status,
                    access_token=f'access-{role}',
                    refresh_token=f'refresh-{role}-' + ('x' * 70),
                )
                with patch('accounts.services.api_request', return_value=payload):
                    res = client.post(
                        '/login/',
                        {
                            'email': 'user@forsa.dz',
                            'password': 'password123',
                            # Browser-supplied role must be completely ignored
                            'role': 'ADMIN',
                        },
                    )

                self.assertRedirects(res, expected_url, fetch_redirect_response=False)
                self.assertNotEqual(client.session.session_key, pre_login_key)
                self.assertEqual(client.session[SESSION_ACCESS_TOKEN], f'access-{role}')
                self.assertEqual(client.session[SESSION_USER]['role'], role)

    def test_login_handles_suspended_deleted_invalid_status_and_malformed_response(self):
        for bad_status in ('SUSPENDED', 'DELETED', 'UNKNOWN', ''):
            with self.subTest(bad_status=bad_status):
                with patch(
                    'accounts.services.api_request',
                    return_value=_ms1_login_payload(status=bad_status),
                ):
                    res = self.client.post(
                        '/login/',
                        {'email': 'user@forsa.dz', 'password': 'password123'},
                    )
                self.assertEqual(res.status_code, 200)
                self.assertFalse(res.context['form'].is_valid() and not res.context['form'].non_field_errors())
                self.assertNotIn(SESSION_ACCESS_TOKEN, self.client.session)
                self.assertNotContains(res, 'jwt-access-token')

        with patch('accounts.services.api_request', return_value={'unexpected': True}):
            res = self.client.post(
                '/login/',
                {'email': 'user@forsa.dz', 'password': 'password123'},
            )
        self.assertEqual(res.status_code, 200)
        self.assertNotIn(SESSION_ACCESS_TOKEN, self.client.session)

    def test_safe_next_redirect_and_external_rejection(self):
        with patch(
            'accounts.services.api_request',
            return_value=_ms1_login_payload(role='CUSTOMER'),
        ):
            safe_res = self.client.post(
                '/login/',
                {
                    'email': 'user@forsa.dz',
                    'password': 'password123',
                    'next': '/trust/?tab=reviews',
                },
            )
        self.assertRedirects(safe_res, '/trust/?tab=reviews', fetch_redirect_response=False)

        for unsafe_next in (
            'https://evil.example/steal',
            '//evil.example/redirect',
            'javascript:alert(1)',
        ):
            with self.subTest(unsafe_next=unsafe_next):
                client = Client()
                get_res = client.get('/login/', {'next': unsafe_next})
                self.assertEqual(get_res.status_code, 200)
                self.assertEqual(get_res.context['next'], '')
                self.assertNotContains(get_res, unsafe_next)

                with patch(
                    'accounts.services.api_request',
                    return_value=_ms1_login_payload(role='CUSTOMER'),
                ):
                    post_res = client.post(
                        '/login/',
                        {
                            'email': 'user@forsa.dz',
                            'password': 'password123',
                            'next': unsafe_next,
                        },
                    )
                self.assertRedirects(post_res, '/', fetch_redirect_response=False)

    def test_admin_login_accepts_admin_and_rotates_session_key(self):
        self.client.get('/admin/login/')
        pre_key = self.client.session.session_key

        with patch(
            'accounts.services.api_request',
            return_value=_ms1_login_payload(role='ADMIN', status='ACTIVE'),
        ):
            res = self.client.post(
                '/admin/login/',
                {'email': 'admin@forsa.dz', 'password': 'admin-password'},
            )

        self.assertRedirects(res, '/trust/', fetch_redirect_response=False)
        self.assertNotEqual(self.client.session.session_key, pre_key)
        self.assertEqual(self.client.session[SESSION_USER]['role'], 'ADMIN')

    def test_admin_login_rejects_non_admin_revokes_token_and_creates_no_session(self):
        for non_admin_role in ('CUSTOMER', 'MERCHANT'):
            with self.subTest(role=non_admin_role):
                client = Client()
                calls = []

                def side_effect(service, method, path, **kwargs):
                    calls.append((service, method, path, kwargs))
                    if path == '/api/auth/login':
                        return _ms1_login_payload(
                            role=non_admin_role,
                            refresh_token='refresh-to-revoke-' + ('a' * 60),
                        )
                    if path == '/api/auth/logout':
                        return {'message': 'Déconnexion réussie.'}
                    raise AssertionError(f'Unexpected call: {path}')

                with patch('accounts.services.api_request', side_effect=side_effect):
                    res = client.post(
                        '/admin/login/',
                        {
                            'email': 'customer@forsa.dz',
                            'password': 'password123',
                            'role': 'ADMIN',  # Must be ignored
                        },
                    )

                self.assertEqual(res.status_code, 200)
                self.assertContains(res, 'administrateurs')
                self.assertNotIn(SESSION_ACCESS_TOKEN, client.session)
                self.assertNotIn(SESSION_REFRESH_TOKEN, client.session)
                self.assertNotIn(SESSION_USER, client.session)
                self.assertEqual(len(calls), 2)
                self.assertEqual(calls[1][2], '/api/auth/logout')
                self.assertIsNone(calls[1][3]['request'])
                self.assertEqual(
                    calls[1][3]['json_data'],
                    {'refreshToken': 'refresh-to-revoke-' + ('a' * 60)},
                )

    def test_admin_login_creates_no_session_even_if_revocation_fails(self):
        def side_effect(service, method, path, **kwargs):
            if path == '/api/auth/login':
                return _ms1_login_payload(role='CUSTOMER')
            raise ApiClientError('Down', status_code=503, code='SERVICE_UNAVAILABLE')

        with patch('accounts.services.api_request', side_effect=side_effect):
            res = self.client.post(
                '/admin/login/',
                {'email': 'customer@forsa.dz', 'password': 'password123'},
            )

        self.assertEqual(res.status_code, 200)
        self.assertNotIn(SESSION_ACCESS_TOKEN, self.client.session)
        self.assertNotIn(SESSION_USER, self.client.session)


class LogoutViewTests(TestCase):
    def _seed_authenticated_client(self, client: Client, *, access='expired-jwt', refresh='r' * 80):
        session = client.session
        session[SESSION_ACCESS_TOKEN] = access
        session[SESSION_REFRESH_TOKEN] = refresh
        session[SESSION_USER] = {
            'id': 'u-1',
            'email': 'user@forsa.dz',
            'fullName': 'Client Test',
            'role': 'CUSTOMER',
            'status': 'ACTIVE',
        }
        session.save()

    def test_logout_rejects_get_and_requires_csrf(self):
        get_res = self.client.get('/logout/')
        self.assertEqual(get_res.status_code, 405)

        csrf_client = Client(enforce_csrf_checks=True)
        self._seed_authenticated_client(csrf_client)
        no_csrf_res = csrf_client.post('/logout/')
        self.assertEqual(no_csrf_res.status_code, 403)
        self.assertIn(SESSION_ACCESS_TOKEN, csrf_client.session)

        home = csrf_client.get('/')
        csrf_token = home.cookies['csrftoken'].value
        with patch('accounts.services.api_request', return_value={'message': 'OK'}):
            ok_res = csrf_client.post('/logout/', HTTP_X_CSRFTOKEN=csrf_token)
        self.assertRedirects(ok_res, '/', fetch_redirect_response=False)
        self.assertNotIn(SESSION_ACCESS_TOKEN, csrf_client.session)

    def test_logout_sends_json_body_without_refreshing_access_token(self):
        self._seed_authenticated_client(self.client, access='expired-access', refresh='refresh-token-xyz')

        logout_resp = MagicMock(status_code=200, ok=True, content=b'{"message":"OK"}')
        logout_resp.json.return_value = {'message': 'OK'}

        with (
            patch('core.api_client.requests.request', return_value=logout_resp) as mock_req,
            patch('core.api_client.requests.post') as mock_refresh_post,
        ):
            res = self.client.post('/logout/')

        self.assertRedirects(res, '/', fetch_redirect_response=False)
        mock_refresh_post.assert_not_called()
        mock_req.assert_called_once()
        self.assertEqual(mock_req.call_args.kwargs['json'], {'refreshToken': 'refresh-token-xyz'})
        self.assertEqual(mock_req.call_args.kwargs['headers'], {})
        self.assertNotIn(SESSION_ACCESS_TOKEN, self.client.session)
        self.assertNotIn(SESSION_REFRESH_TOKEN, self.client.session)
        self.assertNotIn(SESSION_USER, self.client.session)

    def test_logout_clears_local_session_even_when_ms1_fails(self):
        self._seed_authenticated_client(self.client)

        with patch(
            'accounts.services.api_request',
            side_effect=ApiClientError('MS1 down', status_code=503, code='SERVICE_UNAVAILABLE'),
        ):
            res = self.client.post('/logout/')

        self.assertRedirects(res, '/', fetch_redirect_response=False)
        self.assertNotIn(SESSION_ACCESS_TOKEN, self.client.session)
        self.assertNotIn(SESSION_REFRESH_TOKEN, self.client.session)
        self.assertNotIn(SESSION_USER, self.client.session)
