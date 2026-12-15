"""Idempotent canonical food-category seed command (`python manage.py seed_categories`).

Direct translation of the category seed list in
``services/ms2-catalogue/prisma/seed.ts`` (preserving exact slugs, French and
Arabic labels, icons, and sort order without creating duplicates or
overwriting existing rows on repeated execution).
"""

from __future__ import annotations

from django.core.management.base import BaseCommand
from django.db import transaction

from catalogue.models import Category

CANONICAL_CATEGORIES: tuple[dict[str, object], ...] = (
    {
        "slug": "bakeries",
        "name_fr": "Boulangeries & Pâtisseries",
        "name_ar": "مخابز وحلويات",
        "icon": "croissant",
        "sort_order": 1,
    },
    {
        "slug": "fruits-vegetables",
        "name_fr": "Fruits & Légumes",
        "name_ar": "فواكه وخضروات",
        "icon": "apple",
        "sort_order": 2,
    },
    {
        "slug": "meals-catering",
        "name_fr": "Repas & Traiteurs",
        "name_ar": "وجبات وأطعمة جاهزة",
        "icon": "utensils",
        "sort_order": 3,
    },
    {
        "slug": "groceries",
        "name_fr": "Épicerie & Produits frais",
        "name_ar": "بقالة ومنتجات طازجة",
        "icon": "shopping",
        "sort_order": 4,
    },
    {
        "slug": "dairy",
        "name_fr": "Produits Laitiers",
        "name_ar": "منتجات الألبان",
        "icon": "milk",
        "sort_order": 5,
    },
    {
        "slug": "butchery",
        "name_fr": "Boucherie & Volailles",
        "name_ar": "لحوم ودواجن",
        "icon": "meat",
        "sort_order": 6,
    },
    {
        "slug": "seafood",
        "name_fr": "Poissonnerie & Mer",
        "name_ar": "أسماك ومأكولات بحرية",
        "icon": "fish",
        "sort_order": 7,
    },
    {
        "slug": "beverages",
        "name_fr": "Jus & Boissons Fraîches",
        "name_ar": "عصائر ومشروبات طازجة",
        "icon": "cup",
        "sort_order": 8,
    },
)


def seed_canonical_categories() -> tuple[int, int]:
    """Ensure all 8 canonical food categories exist without overwriting existing rows."""
    created_count = 0
    existing_count = 0

    with transaction.atomic():
        for entry in CANONICAL_CATEGORIES:
            _obj, created = Category.objects.get_or_create(
                slug=entry["slug"],
                defaults={
                    "name_fr": entry["name_fr"],
                    "name_ar": entry["name_ar"],
                    "icon": entry["icon"],
                    "sort_order": entry["sort_order"],
                },
            )
            if created:
                created_count += 1
            else:
                existing_count += 1

    return created_count, existing_count


class Command(BaseCommand):
    help = "Seed the 8 canonical FORSA food categories idempotently."

    def handle(self, *args, **options):
        created_count, existing_count = seed_canonical_categories()
        self.stdout.write(
            self.style.SUCCESS(
                f"Categories seeded: created={created_count}, already_present={existing_count}."
            )
        )
