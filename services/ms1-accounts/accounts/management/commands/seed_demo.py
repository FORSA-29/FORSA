"""Commande Django pour injecter les comptes, boutiques et justificatifs de démonstration."""
from __future__ import annotations

from django.core.management.base import BaseCommand
from django.utils import timezone

from accounts.models import Role, User, UserPreferences, UserStatus
from shops.models import DocumentStatus, DocumentType, Shop, ShopDocument, ShopStatus

SAMPLE_PDF_BYTES = (
    b"%PDF-1.4\n"
    b"1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n"
    b"2 0 obj<</Type/Pages/Count 1/Kids[3 0 R]>>endobj\n"
    b"3 0 obj<</Type/Page/MediaBox[0 0 300 144]/Parent 2 0 R/Resources<<>>>>endobj\n"
    b"xref\n0 4\n0000000000 65535 f \n0000000009 00000 n \n"
    b"0000000052 00000 n \n0000000101 00000 n \n"
    b"trailer<</Size 4/Root 1 0 R>>\nstartxref\n178\n%%EOF\n"
)

SAMPLE_JPEG_BYTES = bytes(
    [
        0xFF, 0xD8, 0xFF, 0xE0, 0x00, 0x10, 0x4A, 0x46, 0x49, 0x46, 0x00, 0x01,
        0x01, 0x01, 0x00, 0x48, 0x00, 0x48, 0x00, 0x00, 0xFF, 0xD9,
    ]
)

DEFAULT_OPENING_HOURS = {
    "sunday": {"open": "08:00", "close": "20:00", "closed": False},
    "monday": {"open": "08:00", "close": "20:00", "closed": False},
    "tuesday": {"open": "08:00", "close": "20:00", "closed": False},
    "wednesday": {"open": "08:00", "close": "20:00", "closed": False},
    "thursday": {"open": "08:00", "close": "20:00", "closed": False},
    "friday": {"open": "08:00", "close": "12:00", "closed": True},
    "saturday": {"open": "08:00", "close": "20:00", "closed": False},
}


def _upsert_user(
    *,
    email: str,
    password: str,
    full_name: str,
    phone_e164: str,
    roles: list[str],
    active_mode: str,
) -> User:
    user = User.objects.filter(email=email).first() or User.objects.filter(phone_e164=phone_e164).first()
    if user is None:
        user = User.objects.create_user(
            email=email,
            password=password,
            full_name=full_name,
            phone_e164=phone_e164,
            roles=roles,
            active_mode=active_mode,
            status=UserStatus.ACTIVE,
            email_verified_at=timezone.now(),
            is_staff=Role.ADMIN in roles,
            is_superuser=Role.ADMIN in roles,
        )
    else:
        if not User.objects.filter(email=email).exclude(pk=user.pk).exists():
            user.email = email
        if not User.objects.filter(phone_e164=phone_e164).exclude(pk=user.pk).exists():
            user.phone_e164 = phone_e164
        user.full_name = full_name
        user.roles = roles
        user.active_mode = active_mode
        user.status = UserStatus.ACTIVE
        user.email_verified_at = user.email_verified_at or timezone.now()
        user.set_password(password)
        user.save()
        user.sync_groups()

    UserPreferences.objects.get_or_create(
        user=user,
        defaults={
            "preferred_location": "Alger Centre",
            "search_radius_km": 10,
            "push_enabled": True,
            "telegram_notifications": False,
        },
    )
    return user


def _seed_shop_and_docs(
    *,
    user: User,
    name: str,
    category: str,
    registry_number: str,
    address: str,
    latitude: float,
    longitude: float,
    phone: str,
    verification_status: str,
    slug: str,
) -> Shop:
    shop, _ = Shop.objects.update_or_create(
        user=user,
        defaults={
            "name": name,
            "category": category,
            "registry_number": registry_number,
            "address": address,
            "latitude": latitude,
            "longitude": longitude,
            "phone": phone,
            "opening_hours": DEFAULT_OPENING_HOURS,
            "verification_status": verification_status,
        },
    )

    doc_status = (
        DocumentStatus.VALIDATED
        if verification_status == ShopStatus.APPROVED
        else DocumentStatus.SUBMITTED
    )
    if not shop.documents.exists():
        ShopDocument.objects.create(
            shop=shop,
            type=DocumentType.COMMERCIAL_REGISTER,
            filename=f"rc_{slug}.pdf",
            original_name=f"registre_commerce_{slug}.pdf",
            mime_type="application/pdf",
            size=len(SAMPLE_PDF_BYTES),
            file_data=SAMPLE_PDF_BYTES,
            status=doc_status,
        )
        ShopDocument.objects.create(
            shop=shop,
            type=DocumentType.TAX_ID,
            filename=f"nif_{slug}.pdf",
            original_name=f"numero_fiscal_{slug}.pdf",
            mime_type="application/pdf",
            size=len(SAMPLE_PDF_BYTES),
            file_data=SAMPLE_PDF_BYTES,
            status=doc_status,
        )
        ShopDocument.objects.create(
            shop=shop,
            type=DocumentType.STOREFRONT,
            filename=f"facade_{slug}.jpg",
            original_name=f"devanture_{slug}.jpg",
            mime_type="image/jpeg",
            size=len(SAMPLE_JPEG_BYTES),
            file_data=SAMPLE_JPEG_BYTES,
            status=doc_status,
        )
    return shop


class Command(BaseCommand):
    help = "Injecte les comptes, boutiques et documents de démonstration (MS1)"

    def handle(self, *args, **options) -> None:
        self.stdout.write("[MS1-Seed] Injection des comptes et documents de test...")
        admin = _upsert_user(
            email="admin@forsa.dz",
            password="Admin1234!",
            full_name="Administrateur FORSA",
            phone_e164="+213550000001",
            roles=[Role.ADMIN],
            active_mode="customer",
        )

        la_rose = _upsert_user(
            email="larose@forsa.dz",
            password="Forsa2026!",
            full_name="Gérant La Rose",
            phone_e164="+213550000011",
            roles=[Role.CUSTOMER, Role.MERCHANT],
            active_mode="merchant",
        )
        _seed_shop_and_docs(
            user=la_rose,
            name="Boulangerie La Rose",
            category="Boulangerie-Pâtisserie",
            registry_number="16/00-0111222 B 21",
            address="15 Rue Didouche Mourad, Alger",
            latitude=36.7689,
            longitude=3.0544,
            phone="+213550000011",
            verification_status=ShopStatus.APPROVED,
            slug="la_rose",
        )

        el_baraka = _upsert_user(
            email="elbaraka@forsa.dz",
            password="Forsa2026!",
            full_name="Gérant El Baraka",
            phone_e164="+213550000012",
            roles=[Role.CUSTOMER, Role.MERCHANT],
            active_mode="merchant",
        )
        _seed_shop_and_docs(
            user=el_baraka,
            name="Primeur El Baraka",
            category="Primeur & Fruits / Légumes",
            registry_number="16/00-0333444 B 22",
            address="28 Avenue Hassiba Ben Bouali, Alger",
            latitude=36.7604,
            longitude=3.0631,
            phone="+213550000012",
            verification_status=ShopStatus.PENDING,
            slug="el_baraka",
        )

        fleur = _upsert_user(
            email="fleur@forsa.dz",
            password="Forsa2026!",
            full_name="Gérante Pâtisserie Fleur",
            phone_e164="+213550000013",
            roles=[Role.CUSTOMER, Role.MERCHANT],
            active_mode="merchant",
        )
        _seed_shop_and_docs(
            user=fleur,
            name="Pâtisserie Fleur",
            category="Boulangerie-Pâtisserie",
            registry_number="35/00-0555666 B 23",
            address="5 Boulevard de l’Indépendance, Boumerdès",
            latitude=36.7664,
            longitude=3.4772,
            phone="+213550000013",
            verification_status=ShopStatus.PENDING,
            slug="fleur",
        )

        _upsert_user(
            email="client1@forsa.dz",
            password="Forsa2026!",
            full_name="Amine Benali",
            phone_e164="+213660000021",
            roles=[Role.CUSTOMER],
            active_mode="customer",
        )
        _upsert_user(
            email="client2@forsa.dz",
            password="Forsa2026!",
            full_name="Sara Khelifi",
            phone_e164="+213770000022",
            roles=[Role.CUSTOMER],
            active_mode="customer",
        )
        self.stdout.write(self.style.SUCCESS(f"[MS1-Seed] Terminé. Admin: {admin.email} (id={admin.id})."))
