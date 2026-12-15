"""Pagination — defaults, clamping and out-of-range behaviour."""

from django.test import SimpleTestCase
from rest_framework.test import APIRequestFactory

from common.pagination import StandardResultsSetPagination


class PaginationTests(SimpleTestCase):
    def setUp(self):
        self.factory = APIRequestFactory()
        self.items = [{"n": i} for i in range(45)]

    def paginate(self, query=""):
        request = self.factory.get(f"/api/offers{query}")
        paginator = StandardResultsSetPagination()
        page = paginator.paginate_queryset(self.items, request)
        return paginator, page

    def test_defaults_are_page_1_limit_20(self):
        paginator, page = self.paginate()
        self.assertEqual(len(page), 20)
        self.assertEqual(
            paginator.pagination,
            {
                "page": 1,
                "limit": 20,
                "total": 45,
                "totalPages": 3,
                "hasNext": True,
                "hasPrev": False,
            },
        )

    def test_second_page_slices_correctly(self):
        paginator, page = self.paginate("?page=2&limit=20")
        self.assertEqual(page[0], {"n": 20})
        self.assertEqual(len(page), 20)
        self.assertEqual(paginator.pagination["hasPrev"], True)
        self.assertEqual(paginator.pagination["hasNext"], True)

    def test_last_page_has_no_next(self):
        paginator, page = self.paginate("?page=3&limit=20")
        self.assertEqual(len(page), 5)
        self.assertEqual(paginator.pagination["hasNext"], False)
        self.assertEqual(paginator.pagination["hasPrev"], True)

    def test_limit_is_capped_at_100(self):
        paginator, _ = self.paginate("?limit=500")
        self.assertEqual(paginator.pagination["limit"], 100)

    def test_limit_minimum_is_1(self):
        paginator, page = self.paginate("?limit=0")
        self.assertEqual(paginator.pagination["limit"], 1)
        self.assertEqual(len(page), 1)

    def test_page_minimum_is_1(self):
        paginator, _ = self.paginate("?page=-5")
        self.assertEqual(paginator.pagination["page"], 1)

    def test_page_past_the_end_returns_empty_list(self):
        paginator, page = self.paginate("?page=99&limit=20")
        self.assertEqual(page, [])
        self.assertEqual(paginator.pagination["page"], 99)
        self.assertEqual(paginator.pagination["hasNext"], False)
        self.assertEqual(paginator.pagination["hasPrev"], True)

    def test_empty_collection(self):
        request = self.factory.get("/api/offers")
        paginator = StandardResultsSetPagination()
        page = paginator.paginate_queryset([], request)
        self.assertEqual(page, [])
        self.assertEqual(paginator.pagination["total"], 0)
        self.assertEqual(paginator.pagination["totalPages"], 0)
        self.assertEqual(paginator.pagination["hasNext"], False)

    def test_non_numeric_values_fall_back_to_defaults(self):
        paginator, page = self.paginate("?page=abc&limit=xyz")
        self.assertEqual(paginator.pagination["page"], 1)
        self.assertEqual(paginator.pagination["limit"], 20)
        self.assertEqual(len(page), 20)

    def test_numeric_prefix_is_accepted_like_javascript_parseint(self):
        paginator, _ = self.paginate("?page=2abc&limit=10px")
        self.assertEqual(paginator.pagination["page"], 2)
        self.assertEqual(paginator.pagination["limit"], 10)
