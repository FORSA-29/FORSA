"""Notifications (MS5) placeholder views.

MS5 has no source code or API yet (only a README). No notification history can
be fetched, so this page only explains the current state of the service.
"""

from django.shortcuts import render


def index(request):
    return render(
        request,
        'core/placeholder.html',
        {
            'page_title': 'Notifications',
            'page_lead': (
                "Les e-mails de confirmation et les alertes de compte dépendent du "
                "service MS5."
            ),
            'phase_label': 'Bloqué — MS5 absent',
            'phase_variant': 'danger',
            'notes': [
                "MS5 (services/ms5-notifications) ne contient aujourd'hui qu'un README : "
                "aucun endpoint n'existe.",
                "Aucune notification ne peut être listée tant que MS5 n'est pas livré.",
                "Cette page sera branchée sur les vraies API MS5 dès qu'elles existeront.",
            ],
            'icon': 'bell-slash',
        },
    )
