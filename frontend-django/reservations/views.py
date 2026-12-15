"""Reservations (MS3) placeholder views.

MS3 has no source code or API yet (only a README), so nothing here may pretend
to reserve, cancel or pick up an offer.
"""

from django.shortcuts import render


def index(request):
    return render(
        request,
        'core/placeholder.html',
        {
            'page_title': 'Réservations',
            'page_lead': (
                "La réservation de paniers, le QR code de retrait et la validation "
                "en boutique dépendent du service MS3."
            ),
            'phase_label': 'Bloqué — MS3 absent',
            'phase_variant': 'danger',
            'notes': [
                "MS3 (services/ms3-reservations) ne contient aujourd'hui qu'un README : "
                "aucun endpoint n'existe.",
                "Aucune donnée de réservation ne peut être créée ni affichée tant que "
                "MS3 n'est pas livré.",
                "Cette page sera branchée sur les vraies API MS3 dès qu'elles existeront.",
            ],
            'icon': 'calendar-x',
        },
    )
