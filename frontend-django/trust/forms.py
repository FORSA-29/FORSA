"""Django forms for MS4 Trust & Moderation endpoints.

Validation constraints mirror ``services/ms4-trust`` controllers and upload
middleware directly. These forms enforce server-side validation and never
accept browser-controlled role or permission fields.
"""

from __future__ import annotations

import os
import re
from datetime import datetime, timedelta, timezone as dt_timezone

from django import forms
from django.core.exceptions import ValidationError
from django.core.validators import RegexValidator

from trust.services import (
    ACCOUNT_TARGET_TYPES,
    ALLOWED_REPORT_PHOTO_CONTENT_TYPES,
    ALLOWED_REPORT_PHOTO_EXTENSIONS,
    DATE_CHECK_DECISIONS,
    MAX_REPORT_PHOTO_BYTES,
    OFFER_MODERATION_ACTIONS,
    REPORT_REASONS,
    REPORT_RESOLVE_STATUSES,
)

_SAFE_ID_RE = r'^[A-Za-z0-9][A-Za-z0-9_-]{0,99}$'
_ASCII_DIGITS_RE = re.compile(r'^\d+$')
_DATE_ONLY_RE = re.compile(r'^\d{4}-\d{2}-\d{2}$')
_ISO_DATETIME_RE = re.compile(
    r'^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?(Z|[+-]\d{2}:\d{2})$'
)

_MAX_LOG_PAGE = 1_000_000
_MAX_LOG_LIMIT = 100
_AUDIT_DAY_DELTA = timedelta(days=1) - timedelta(milliseconds=1)

_REPORT_REASON_LABELS = {
    'EXPIRED_PRODUCT': 'Produit périmé / DLC dépassée',
    'SPOILED_FOOD': 'Aliment avarié ou impropre',
    'SHOP_CLOSED': 'Boutique fermée durant le retrait',
    'WRONG_QUANTITY': 'Quantité ou contenu non conforme',
    'HYGIENE_ISSUE': "Problème d'hygiène constaté",
    'MISLEADING_OFFER': 'Offre trompeuse',
    'OTHER': 'Autre anomalie',
}
REPORT_REASON_CHOICES = tuple(
    (code, _REPORT_REASON_LABELS[code])
    for code in (
        'EXPIRED_PRODUCT',
        'SPOILED_FOOD',
        'SHOP_CLOSED',
        'WRONG_QUANTITY',
        'HYGIENE_ISSUE',
        'MISLEADING_OFFER',
        'OTHER',
    )
    if code in REPORT_REASONS
)

OFFER_MODERATION_CHOICES = (
    ('APPROVE', 'Approuver'),
    ('REJECT', 'Rejeter'),
)
DATE_CHECK_DECISION_CHOICES = (
    ('APPROVE', 'Approuver'),
    ('REJECT', 'Rejeter'),
)
REPORT_RESOLVE_CHOICES = (
    ('RESOLVED', 'Marquer comme résolu'),
    ('DISMISSED', 'Classer sans suite'),
)
ACCOUNT_TARGET_TYPE_CHOICES = (
    ('', 'Détection automatique'),
    ('ACCOUNT', 'Compte utilisateur'),
    ('SHOP', 'Boutique'),
)

_ID_VALIDATOR = RegexValidator(
    regex=_SAFE_ID_RE,
    message='Identifiant invalide.',
)


def _safe_id_field(*, label: str, required: bool = True, hidden: bool = False) -> forms.CharField:
    widget = forms.HiddenInput() if hidden else forms.TextInput(attrs={'class': 'form-control'})
    return forms.CharField(
        label=label,
        required=required,
        max_length=100,
        validators=[_ID_VALIDATOR],
        widget=widget,
        error_messages={
            'required': f'Le champ {label} est requis.',
            'max_length': f'Le champ {label} ne peut pas dépasser 100 caractères.',
        },
    )


def _parse_audit_date_boundary(raw: str, field_label: str) -> tuple[datetime, bool]:
    if _DATE_ONLY_RE.fullmatch(raw):
        try:
            dt = datetime.strptime(raw, '%Y-%m-%d').replace(tzinfo=dt_timezone.utc)
        except ValueError as exc:
            raise ValidationError(
                f"Paramètre '{field_label}' invalide : la date {raw} n'existe pas."
            ) from exc
        return dt, True

    if not _ISO_DATETIME_RE.fullmatch(raw):
        raise ValidationError(
            f"Paramètre '{field_label}' invalide : format attendu YYYY-MM-DD ou ISO 8601 avec fuseau horaire."
        )

    normalized = f'{raw[:-1]}+00:00' if raw.endswith('Z') else raw
    try:
        dt = datetime.fromisoformat(normalized)
    except ValueError as exc:
        raise ValidationError(
            f"Paramètre '{field_label}' invalide : date/heure inexistante."
        ) from exc
    return dt.astimezone(dt_timezone.utc), False


class ShopLookupForm(forms.Form):
    """Lookup form to target a shop for public MS4 reviews lookup."""

    shopId = _safe_id_field(label='Identifiant boutique', required=True, hidden=False)


class ReviewCreateForm(forms.Form):
    """Customer verified review form matching ``ReviewController.createReview``."""

    shopId = _safe_id_field(label='Boutique', required=True, hidden=True)
    offerId = _safe_id_field(label='Offre', required=False, hidden=True)
    reservationId = _safe_id_field(label='Réservation', required=False, hidden=True)
    rating = forms.IntegerField(
        label='Note (1 à 5)',
        min_value=1,
        max_value=5,
        widget=forms.NumberInput(attrs={'class': 'form-control', 'min': '1', 'max': '5'}),
        error_messages={
            'required': 'Veuillez attribuer une note entre 1 et 5.',
            'invalid': 'Veuillez saisir une note entière valide.',
            'min_value': 'Note minimale : 1.',
            'max_value': 'Note maximale : 5.',
        },
    )
    comment = forms.CharField(
        label='Commentaire (optionnel)',
        required=False,
        max_length=1000,
        widget=forms.Textarea(
            attrs={'class': 'form-control', 'rows': 3, 'maxlength': '1000'}
        ),
        error_messages={
            'max_length': 'Commentaire limité à 1000 caractères.',
        },
    )


class ReportCreateForm(forms.Form):
    """Customer anomaly report form matching ``ReportController.createReport``."""

    shopId = _safe_id_field(label='Boutique', required=True, hidden=True)
    offerId = _safe_id_field(label='Offre', required=False, hidden=True)
    reservationId = _safe_id_field(label='Réservation', required=False, hidden=True)
    reason = forms.ChoiceField(
        label="Motif de l'anomalie",
        choices=REPORT_REASON_CHOICES,
        widget=forms.Select(attrs={'class': 'form-select'}),
        error_messages={
            'required': 'Veuillez sélectionner un motif.',
            'invalid_choice': 'Motif de signalement non valide.',
        },
    )
    description = forms.CharField(
        label="Description de l'anomalie",
        min_length=10,
        max_length=2000,
        widget=forms.Textarea(
            attrs={'class': 'form-control', 'rows': 4, 'minlength': '10', 'maxlength': '2000'}
        ),
        error_messages={
            'required': "Veuillez décrire l'anomalie.",
            'min_length': "Veuillez décrire l'anomalie (minimum 10 caractères).",
            'max_length': 'La description ne peut pas dépasser 2000 caractères.',
        },
    )
    photo = forms.FileField(
        label='Preuve photo (optionnelle)',
        required=False,
        widget=forms.ClearableFileInput(
            attrs={'class': 'form-control', 'accept': '.jpg,.jpeg,.png,.webp,image/jpeg,image/png,image/webp'}
        ),
    )

    def clean_photo(self):
        uploaded = self.cleaned_data.get('photo')
        if not uploaded:
            return None

        name = os.path.basename(str(getattr(uploaded, 'name', '') or '')).strip()
        _, ext = os.path.splitext(name)
        if not name or ext.lower() not in ALLOWED_REPORT_PHOTO_EXTENSIONS:
            raise ValidationError(
                'Format de preuve non supporté (JPG, JPEG, PNG ou WEBP requis).',
                code='invalid_extension',
            )

        raw_mime = getattr(uploaded, 'content_type', None)
        content_type = str(raw_mime or '').split(';', 1)[0].strip().lower()
        if content_type not in ALLOWED_REPORT_PHOTO_CONTENT_TYPES:
            raise ValidationError(
                'Type MIME de preuve non supporté (JPG, JPEG, PNG ou WEBP requis).',
                code='invalid_mime',
            )

        size = getattr(uploaded, 'size', None)
        if isinstance(size, int):
            if size <= 0:
                raise ValidationError('Le fichier image est vide.', code='empty_file')
            if size > MAX_REPORT_PHOTO_BYTES:
                raise ValidationError(
                    'La taille du fichier dépasse la limite autorisée (5 Mo maximum).',
                    code='file_too_large',
                )
        return uploaded


class MerchantRejectForm(forms.Form):
    """Admin form to reject a pending merchant verification dossier."""

    reason = forms.CharField(
        label='Motif du rejet',
        min_length=5,
        widget=forms.Textarea(attrs={'class': 'form-control', 'rows': 3, 'minlength': '5'}),
        error_messages={
            'required': 'Le motif de rejet est obligatoire.',
            'min_length': 'Le motif de rejet doit contenir au moins 5 caractères.',
        },
    )


class OfferModerateForm(forms.Form):
    """Admin form to approve or reject an offer in moderation."""

    action = forms.ChoiceField(
        label='Décision',
        choices=tuple((v, l) for v, l in OFFER_MODERATION_CHOICES if v in OFFER_MODERATION_ACTIONS),
        widget=forms.Select(attrs={'class': 'form-select'}),
        error_messages={'invalid_choice': 'Action invalide (APPROVE ou REJECT).'},
    )
    reason = forms.CharField(
        label='Motif / commentaire (optionnel)',
        required=False,
        max_length=1000,
        widget=forms.Textarea(attrs={'class': 'form-control', 'rows': 2, 'maxlength': '1000'}),
        error_messages={'max_length': 'Le motif ne peut pas dépasser 1000 caractères.'},
    )


class DateCheckDecideForm(forms.Form):
    """Admin form to decide on an OCR date verification check."""

    decision = forms.ChoiceField(
        label='Décision OCR',
        choices=tuple((v, l) for v, l in DATE_CHECK_DECISION_CHOICES if v in DATE_CHECK_DECISIONS),
        widget=forms.Select(attrs={'class': 'form-select'}),
        error_messages={'invalid_choice': 'Décision invalide (APPROVE ou REJECT).'},
    )
    note = forms.CharField(
        label='Note de modération (optionnelle)',
        required=False,
        max_length=1000,
        widget=forms.Textarea(attrs={'class': 'form-control', 'rows': 2, 'maxlength': '1000'}),
        error_messages={'max_length': 'La note ne peut pas dépasser 1000 caractères.'},
    )


class ReportResolveForm(forms.Form):
    """Admin form to resolve or dismiss an OPEN anomaly report."""

    status = forms.ChoiceField(
        label='Décision',
        choices=tuple((v, l) for v, l in REPORT_RESOLVE_CHOICES if v in REPORT_RESOLVE_STATUSES),
        widget=forms.Select(attrs={'class': 'form-select'}),
        error_messages={'invalid_choice': 'Statut invalide (RESOLVED ou DISMISSED).'},
    )
    resolutionNote = forms.CharField(
        label='Note de résolution (optionnelle)',
        required=False,
        max_length=1000,
        widget=forms.Textarea(attrs={'class': 'form-control', 'rows': 2, 'maxlength': '1000'}),
        error_messages={'max_length': 'La note ne peut pas dépasser 1000 caractères.'},
    )


class ReviewDeleteForm(forms.Form):
    """Admin form to remove a customer review with an optional audit reason."""

    reason = forms.CharField(
        label='Motif de suppression (optionnel)',
        required=False,
        max_length=500,
        widget=forms.Textarea(attrs={'class': 'form-control', 'rows': 2, 'maxlength': '500'}),
        error_messages={'max_length': 'Le motif ne peut pas dépasser 500 caractères.'},
    )


class SuspendAccountForm(forms.Form):
    """Admin form to suspend a user account or merchant shop."""

    reason = forms.CharField(
        label='Motif de suspension',
        min_length=5,
        widget=forms.Textarea(attrs={'class': 'form-control', 'rows': 2, 'minlength': '5'}),
        error_messages={
            'required': 'Le motif de suspension est requis.',
            'min_length': 'Le motif de suspension doit contenir au moins 5 caractères.',
        },
    )
    targetType = forms.ChoiceField(
        label='Type de cible',
        required=False,
        choices=tuple(
            (val, lbl)
            for val, lbl in ACCOUNT_TARGET_TYPE_CHOICES
            if val == '' or val in ACCOUNT_TARGET_TYPES
        ),
        widget=forms.Select(attrs={'class': 'form-select'}),
        error_messages={'invalid_choice': 'Le paramètre targetType doit être ACCOUNT ou SHOP.'},
    )


class AuditLogFilterForm(forms.Form):
    """Query-parameter filter form matching MS4 ``GET /api/admin/logs``."""

    page = forms.CharField(
        label='Page',
        required=False,
        widget=forms.NumberInput(attrs={'class': 'form-control', 'min': '1', 'max': str(_MAX_LOG_PAGE)}),
    )
    limit = forms.CharField(
        label='Limite par page',
        required=False,
        widget=forms.NumberInput(attrs={'class': 'form-control', 'min': '1', 'max': str(_MAX_LOG_LIMIT)}),
    )
    action = forms.CharField(
        label='Action',
        required=False,
        max_length=100,
        widget=forms.TextInput(attrs={'class': 'form-control'}),
        error_messages={'max_length': 'Action limitée à 100 caractères.'},
    )
    actorId = forms.CharField(
        label='Acteur (ID)',
        required=False,
        max_length=100,
        widget=forms.TextInput(attrs={'class': 'form-control'}),
        error_messages={'max_length': 'Identifiant acteur limité à 100 caractères.'},
    )
    targetType = forms.CharField(
        label='Type de cible',
        required=False,
        max_length=100,
        widget=forms.TextInput(attrs={'class': 'form-control'}),
        error_messages={'max_length': 'Type de cible limité à 100 caractères.'},
    )
    targetId = forms.CharField(
        label='Cible (ID)',
        required=False,
        max_length=100,
        widget=forms.TextInput(attrs={'class': 'form-control'}),
        error_messages={'max_length': 'Identifiant cible limité à 100 caractères.'},
    )
    q = forms.CharField(
        label='Recherche',
        required=False,
        max_length=200,
        widget=forms.TextInput(attrs={'class': 'form-control', 'type': 'search'}),
        error_messages={'max_length': 'Recherche limitée à 200 caractères.'},
    )
    to = forms.CharField(
        label="Jusqu'au",
        required=False,
        max_length=40,
        widget=forms.TextInput(attrs={'class': 'form-control', 'placeholder': 'YYYY-MM-DD'}),
        error_messages={'max_length': 'Date de fin invalide.'},
    )

    def __init__(self, *args, **kwargs):
        super().__init__(*args, **kwargs)
        # ``from`` is a Python keyword so it is registered on the form instance.
        self.fields['from'] = forms.CharField(
            label='À partir du',
            required=False,
            max_length=40,
            widget=forms.TextInput(attrs={'class': 'form-control', 'placeholder': 'YYYY-MM-DD'}),
            error_messages={'max_length': 'Date de début invalide.'},
        )
        ordered = {}
        for name in ('page', 'limit', 'action', 'actorId', 'targetType', 'targetId', 'q', 'from', 'to'):
            ordered[name] = self.fields[name]
        self.fields = ordered

    def clean_page(self):
        raw = str(self.cleaned_data.get('page') or '').strip()
        if not raw:
            return None
        if not raw.isascii() or not _ASCII_DIGITS_RE.fullmatch(raw):
            raise ValidationError('Le paramètre page doit être un entier.')
        value = int(raw)
        if value < 1 or value > _MAX_LOG_PAGE:
            raise ValidationError(
                f'Le paramètre page doit être compris entre 1 et {_MAX_LOG_PAGE}.'
            )
        return value

    def clean_limit(self):
        raw = str(self.cleaned_data.get('limit') or '').strip()
        if not raw:
            return None
        if not raw.isascii() or not _ASCII_DIGITS_RE.fullmatch(raw):
            raise ValidationError('Le paramètre limit doit être un entier.')
        value = int(raw)
        if value < 1 or value > _MAX_LOG_LIMIT:
            raise ValidationError(
                f'Le paramètre limit doit être compris entre 1 et {_MAX_LOG_LIMIT}.'
            )
        return value

    def clean_to(self):
        raw = str(self.cleaned_data.get('to') or '').strip()
        if not raw:
            return ''
        _parse_audit_date_boundary(raw, 'to')
        return raw

    def clean(self):
        cleaned = super().clean()
        raw_from = str(cleaned.get('from') or '').strip()
        if raw_from:
            try:
                from_dt, _ = _parse_audit_date_boundary(raw_from, 'from')
            except ValidationError as exc:
                self.add_error('from', exc)
                return cleaned
            cleaned['from'] = raw_from
        else:
            from_dt = None
            cleaned['from'] = ''

        raw_to = str(cleaned.get('to') or '').strip()
        if from_dt is not None and raw_to and 'to' not in self.errors:
            to_dt, to_date_only = _parse_audit_date_boundary(raw_to, 'to')
            upper_bound = to_dt + _AUDIT_DAY_DELTA if to_date_only else to_dt
            if from_dt > upper_bound:
                self.add_error(
                    'from',
                    "Le paramètre 'from' ne peut pas être postérieur au paramètre 'to'.",
                )
        return cleaned
