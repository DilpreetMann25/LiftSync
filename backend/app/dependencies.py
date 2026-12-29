"""Shared FastAPI dependencies.

get_current_user is the one that matters. Any endpoint that declares
it becomes authenticated -- no token, no access -- and receives the
logged-in user without doing any work itself.

That single line is what turns "show me the workouts" into "show me
MY workouts". Postgres has no idea who is logged in; this is where
that knowledge lives.
"""

from fastapi import Depends, HTTPException, status
from fastapi.security import OAuth2PasswordBearer
from sqlalchemy import text
from sqlalchemy.engine import Connection

from app.db import get_connection
from app.security import decode_access_token

# Tells FastAPI where tokens come from. Two effects:
#   1. It pulls the token out of the Authorization header for you.
#   2. /docs grows an "Authorize" button wired to that login URL.
oauth2_scheme = OAuth2PasswordBearer(tokenUrl="/api/v1/auth/login")

# Same, but returns None instead of a 401 when there's no token -- for
# endpoints that work for everyone but show more to signed-in users.
optional_oauth2_scheme = OAuth2PasswordBearer(tokenUrl="/api/v1/auth/login", auto_error=False)

# One definition of "the user row", shared by every lookup below.
USER_COLUMNS = "id, email, display_name, height_cm, timezone, units::text AS units"


def _load_user(conn: Connection, user_id: int) -> dict | None:
    row = conn.execute(
        text(f"SELECT {USER_COLUMNS} FROM users WHERE id = :user_id;"),
        {"user_id": user_id},
    ).mappings().first()
    return dict(row) if row else None


def get_current_user(
    token: str = Depends(oauth2_scheme),
    conn: Connection = Depends(get_connection),
) -> dict:
    """Resolve the bearer token into a real user row.

    Dependencies can depend on other dependencies -- this one uses
    both oauth2_scheme and get_connection, and FastAPI resolves the
    whole chain before your endpoint runs.
    """
    credentials_error = HTTPException(
        status_code=status.HTTP_401_UNAUTHORIZED,
        detail="Could not validate credentials",
        # Required by the HTTP spec for 401 responses; clients use it
        # to work out how they are supposed to authenticate.
        headers={"WWW-Authenticate": "Bearer"},
    )

    user_id = decode_access_token(token)
    if user_id is None:
        raise credentials_error

    # A valid signature is not enough. The token could belong to an
    # account deleted five minutes ago, so we still confirm the user
    # exists. This is the database round-trip JWTs were meant to
    # avoid -- a deliberate trade of a little speed for correctness.
    user = _load_user(conn, user_id)
    if user is None:
        raise credentials_error

    return user


def get_optional_user(
    token: str | None = Depends(optional_oauth2_scheme),
    conn: Connection = Depends(get_connection),
) -> dict | None:
    """The signed-in user if there is a valid token, otherwise None.

    A bad or expired token is treated as anonymous rather than an
    error: the endpoints using this are readable by anyone anyway.
    """
    if not token:
        return None
    user_id = decode_access_token(token)
    return _load_user(conn, user_id) if user_id is not None else None
