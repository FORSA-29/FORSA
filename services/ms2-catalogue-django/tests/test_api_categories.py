"""GET /api/categories — contract and ordering."""

from rest_framework.test import APITestCase

from catalogue.models import Category

from .api_helpers import make_category


class CategoryEndpointTests(APITestCase):
    def test_returns_all_categories_ordered_by_sort_order(self):
        make_category(slug="second", sort_order=2, name_fr="Deux")
        make_category(slug="first", sort_order=1, name_fr="Un")

        response = self.client.get("/api/categories")

        self.assertEqual(response.status_code, 200)
        body = response.json()
        self.assertEqual(set(body), {"data"})
        self.assertEqual([c["slug"] for c in body["data"]], ["first", "second"])

    def test_exact_field_names_and_values(self):
        category = make_category()
        body = self.client.get("/api/categories").json()

        self.assertEqual(
            body["data"][0],
            {
                "id": category.id,
                "slug": "bakeries",
                "nameFr": "Boulangeries",
                "nameAr": "مخابز",
                "icon": "🥖",
                "sortOrder": 1,
            },
        )

    def test_null_icon_is_preserved(self):
        make_category(icon=None)
        self.assertIsNone(self.client.get("/api/categories").json()["data"][0]["icon"])

    def test_empty_list(self):
        self.assertEqual(self.client.get("/api/categories").json(), {"data": []})

    def test_trailing_slash_is_accepted(self):
        self.assertEqual(self.client.get("/api/categories/").status_code, 200)

    def test_not_paginated(self):
        for index in range(25):
            Category.objects.create(
                slug=f"cat-{index}",
                name_fr=f"Categorie {index}",
                name_ar="فئة",
                sort_order=index,
            )
        body = self.client.get("/api/categories").json()
        self.assertEqual(len(body["data"]), 25)
        self.assertNotIn("pagination", body)

    def test_wrong_method_is_404_like_express(self):
        self.assertEqual(self.client.post("/api/categories").status_code, 404)
