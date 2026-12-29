"""Encryption for secrets stored in the database.

WHY ENCRYPT IN THE APP WHEN RDS IS ALREADY ENCRYPTED?
-----------------------------------------------------
RDS encryption protects the disk. If someone pulled the physical drive
or copied a snapshot file, they'd see nothing. But anything that can run
a query -- a SQL injection bug, a database dump, a backup restored
somewhere careless -- reads the rows in plain text.

Encrypting here means a user's Hevy key is stored as gibberish, and the
key that unlocks it lives in Parameter Store, never in the database. An
attacker needs both. That's defence in depth: two independent layers,
so one failing isn't enough.

Fernet (from the `cryptography` library) is authenticated encryption:
it also detects tampering, so a modified token fails to decrypt rather
than silently decrypting to garbage.
"""

from cryptography.fernet import Fernet, InvalidToken

from app.config import FIELD_ENCRYPTION_KEY


def _fernet() -> Fernet:
    if not FIELD_ENCRYPTION_KEY:
        raise RuntimeError("FIELD_ENCRYPTION_KEY is not set. See .env.example.")
    return Fernet(FIELD_ENCRYPTION_KEY.encode())


def encrypt_secret(plaintext: str) -> str:
    return _fernet().encrypt(plaintext.encode()).decode()


def decrypt_secret(token: str) -> str:
    try:
        return _fernet().decrypt(token.encode()).decode()
    except InvalidToken as exc:
        # The usual cause: FIELD_ENCRYPTION_KEY was changed after secrets
        # were stored with the old one. They can't be recovered -- the
        # user has to reconnect.
        raise RuntimeError(
            "A stored secret could not be decrypted. Was FIELD_ENCRYPTION_KEY changed?"
        ) from exc
