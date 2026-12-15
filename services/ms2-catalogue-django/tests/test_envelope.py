"""Response envelope helpers: {"data": ...} and pagination shape."""

from django.test import SimpleTestCase
from rest_framework.test import APIRequestFactory

from common.api import created, no_content, ok, paginated
from common.pagination import StandardResultsSetPagination


class EnvelopeTests(SimpleTestCase):
    def test_ok_wraps_payload_in_data(self):
        response = ok({"id": "abc"})
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.data, {"data": {"id": "abc"}})

    def test_ok_accepts_a_list(self):
        response = ok([1, 2, 3])
        self.assertEqual(response.data, {"data": [1, 2, 3]})

    def test_created_is_201(self):
        response = created({"id": "abc"})
        self.assertEqual(response.status_code, 201)
        self.assertEqual(response.data, {"data": {"id": "abc"}})

    def test_no_content_has_empty_body(self):
        response = no_content()
        self.assertEqual(response.status_code, 204)
        self.assertIsNone(response.data)

    def test_paginated_builds_collection_shape(self):
        response = paginated([{"n": 1}], {"page": 1})
        self.assertEqual(
            response.data, {"data": [{"n": 1}], "pagination": {"page": 1}}
        )


class PaginatorResponseTests(SimpleTestCase):
    def setUp(self):
        self.factory = APIRequestFactory()
        self.items = [{"n": i} for i in range(10)]

    def _paginate(self, query=""):
        request = self.factory.get(f"/offers{query}")
        paginator = StandardResultsSetPagination()
        page = paginator.paginate_queryset(self.items, request)
        return paginator, page

    def test_default_response_shape(self):
        paginator, page = self._paginate()
        response = paginator.get_paginated_response(page)
        self.assertEqual(
            list(response.data.keys()), ["data", "pagination"]
        )
        self.assertEqual(
            list(response.data["pagination"].keys()),
            ["page", "limit", "total", "totalPages", "hasNext", "hasPrev"],
        )
        self.assertEqual(len(response.data["data"]), 10)
        self.assertEqual(response.data["pagination"]["total"], 10)
