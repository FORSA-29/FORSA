"""Hasher de mot de passe bcrypt compatible avec les empreintes Node/Prisma ($2b$...)."""
from __future__ import annotations

import bcrypt
from django.contrib.auth.hashers import BasePasswordHasher
from django.utils.crypto import constant_time_compare


class CompatibleBCryptPasswordHasher(BasePasswordHasher):
    """Stocke et vérifie les mots de passe au format bcrypt standard ($2b$...)."""

    algorithm = "bcrypt_raw"
    rounds = 10

    def salt(self) -> bytes:
        return bcrypt.gensalt(self.rounds)

    def encode(self, password: str, salt: bytes | str) -> str:
        salt_bytes = salt.encode("utf-8") if isinstance(salt, str) else salt
        hashed = bcrypt.hashpw(password.encode("utf-8"), salt_bytes)
        return f"{self.algorithm}${hashed.decode('ascii')}"

    def decode(self, encoded: str) -> dict:
        return {"algorithm": self.algorithm, "hash": encoded}

    def verify(self, password: str, encoded: str) -> bool:
        if not encoded:
            return False
        raw_hash = encoded[len("bcrypt_raw$"):] if encoded.startswith("bcrypt_raw$") else encoded
        if not raw_hash.startswith(("$2a$", "$2b$", "$2y$")):
            return False
        try:
            return bcrypt.checkpw(password.encode("utf-8"), raw_hash.encode("ascii"))
        except (ValueError, TypeError):
            return False

    def must_update(self, encoded: str) -> bool:
        return False

    def safe_summary(self, encoded: str) -> dict:
        return {"algorithm": self.algorithm, "hash": "***"}

    def harden_runtime(self, password: str, encoded: str) -> None:
        return None
