"""Django form for filtering public catalogue offers.

The form mirrors the subset of MS2 filters exposed to visitors: ``q``,
``category``, ``minPrice``, ``maxPrice``, ``minDiscount`` and ``sort``.
Pagination (``page``) stays in the view, and ``limit``/``available`` are
enforced by :mod:`catalogue.services`.

This module only validates input; it does not call the API, render anything
or depend on a view.
"""

from __future__ import annotations

from decimal import Decimal

from django import forms
from django.core.exceptions import ValidationError
from django.core.validators import RegexValidator

from catalogue.services import (
    ALLOWED_SORTS,
    MAX_CATEGORY_LENGTH,
    MAX_PRICE,
    MAX_PRICE_DECIMALS,
    MAX_SEARCH_LENGTH,
)

# Must stay in sync with ``catalogue.services._CATEGORY_SLUG_RE``.
CATEGORY_SLUG_RE = r'^[a-z0-9]+(?:-[a-z0-9]+)*$'

_SORT_LABELS = {
    'deadline': 'Date limite',
    'price': 'Prix croissant',
    'discount': 'Réduction la plus forte',
}
SORT_CHOICES = (('', 'Par défaut'),) + tuple(
    (value, _SORT_LABELS[value]) for value in ALLOWED_SORTS
)


class PriceField(forms.DecimalField):
    """Decimal field that also rejects exponent notation (``1e3``)."""

    default_error_messages = {
        'exponent': 'La notation exponentielle n’est pas autorisée.',
    }

    def to_python(self, value):
        if isinstance(value, str) and 'e' in value.strip().lower():
            raise ValidationError(
                self.error_messages['exponent'],
                code='exponent',
            )
        return super().to_python(value)


def _price_field(label: str) -> PriceField:
    return PriceField(
        label=label,
        required=False,
        min_value=Decimal('0'),
        max_value=MAX_PRICE,
        widget=forms.NumberInput(attrs={'step': '0.01', 'min': '0'}),
        error_messages={
            'invalid': 'Saisissez un prix valide.',
            'min_value': 'Le prix ne peut pas être négatif.',
            'max_value': 'Le prix ne peut pas dépasser 999 999 999,99 DA.',
        },
    )


class OfferFilterForm(forms.Form):
    """Validate the public offer filters accepted by MS2."""

    q = forms.CharField(
        label='Recherche',
        required=False,
        max_length=MAX_SEARCH_LENGTH,
        widget=forms.TextInput(
            attrs={'type': 'search', 'placeholder': 'Nom de l’offre'}
        ),
        error_messages={
            'max_length': (
                f'La recherche ne peut pas dépasser {MAX_SEARCH_LENGTH} caractères.'
            ),
        },
    )
    category = forms.CharField(
        label='Catégorie',
        required=False,
        max_length=MAX_CATEGORY_LENGTH,
        validators=[
            RegexValidator(
                regex=CATEGORY_SLUG_RE,
                message='Catégorie invalide : utilisez un identifiant en minuscules.',
            )
        ],
        error_messages={
            'invalid': 'Catégorie invalide : utilisez un identifiant en minuscules.',
            'max_length': (
                f'La catégorie ne peut pas dépasser {MAX_CATEGORY_LENGTH} caractères.'
            ),
        },
    )
    minPrice = _price_field('Prix minimum (DA)')
    maxPrice = _price_field('Prix maximum (DA)')
    minDiscount = forms.IntegerField(
        label='Réduction minimum (%)',
        required=False,
        min_value=0,
        max_value=100,
        error_messages={
            'invalid': 'Saisissez une réduction valide (nombre entier).',
            'min_value': 'La réduction ne peut pas être négative.',
            'max_value': 'La réduction ne peut pas dépasser 100.',
        },
    )
    sort = forms.ChoiceField(
        label='Tri',
        required=False,
        choices=SORT_CHOICES,
        error_messages={'invalid_choice': 'Valeur de tri invalide.'},
    )

    def clean_minPrice(self):
        return self._clean_price_precision('minPrice')

    def clean_maxPrice(self):
        return self._clean_price_precision('maxPrice')

    def _clean_price_precision(self, field_name: str) -> Decimal | None:
        value = self.cleaned_data.get(field_name)
        if value is not None and value.as_tuple().exponent < -MAX_PRICE_DECIMALS:
            raise ValidationError(
                'Le prix ne peut pas avoir plus de deux décimales.',
                code='too_many_decimals',
            )
        return value

    def clean(self):
        cleaned_data = super().clean()
        min_price = cleaned_data.get('minPrice')
        max_price = cleaned_data.get('maxPrice')
        if (
            min_price is not None
            and max_price is not None
            and min_price > max_price
        ):
            self.add_error(
                'maxPrice',
                'Le prix maximum doit être supérieur ou égal au prix minimum.',
            )
        return cleaned_data
