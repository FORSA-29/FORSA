"""Django forms for MS1-backed authentication in the FORSA MS4 frontend."""

from __future__ import annotations

from django import forms


class LoginForm(forms.Form):
    """Email and password login form. Role is never supplied by the browser."""

    email = forms.EmailField(
        label='Adresse e-mail',
        max_length=254,
        widget=forms.EmailInput(
            attrs={
                'class': 'form-control',
                'autocomplete': 'email',
                'placeholder': 'exemple@forsa.dz',
            }
        ),
        error_messages={
            'required': 'Veuillez saisir votre adresse e-mail.',
            'invalid': 'Veuillez saisir une adresse e-mail valide.',
        },
    )
    password = forms.CharField(
        label='Mot de passe',
        strip=False,
        widget=forms.PasswordInput(
            attrs={
                'class': 'form-control',
                'autocomplete': 'current-password',
                'placeholder': 'Votre mot de passe',
            }
        ),
        error_messages={
            'required': 'Veuillez saisir votre mot de passe.',
        },
    )
