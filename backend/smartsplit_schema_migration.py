"""Safely add SmartSplit's account/shared-group schema to an existing SQLite DB.

This script is intentionally additive:
- it backs up the database before changing it;
- it preserves existing groups, expenses, and profile_settings rows;
- legacy groups are not automatically assigned to any account;
- legacy profile_settings are left untouched until an explicit account-claim decision.

Run from the backend folder:
    python smartsplit_schema_migration.py

Or choose a database path:
    DATABASE_PATH=/path/to/smartsplit.db python smartsplit_schema_migration.py
"""

from __future__ import annotations

import os
import shutil
import sqlite3
from datetime import datetime
from pathlib import Path

DEFAULT_DB = Path(__file__).resolve().parent / "smartsplit.db"
DB_PATH = Path(os.environ.get("DATABASE_PATH", str(DEFAULT_DB))).expanduser().resolve()


def table_columns(conn: sqlite3.Connection, table_name: str) -> set[str]:
    """Return column names for an existing SQLite table."""
    return {
        row[1]
        for row in conn.execute(f'PRAGMA table_info("{table_name}")').fetchall()
    }


def table_exists(conn: sqlite3.Connection, table_name: str) -> bool:
    row = conn.execute(
        "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?",
        (table_name,),
    ).fetchone()
    return row is not None


def backup_database(db_path: Path) -> Path:
    """Create a timestamped copy without overwriting an earlier backup."""
    stamp = datetime.now().strftime("%Y%m%d_%H%M%S")
    backup_path = db_path.with_name(f"{db_path.stem}.backup_{stamp}{db_path.suffix}")
    counter = 1
    while backup_path.exists():
        backup_path = db_path.with_name(
            f"{db_path.stem}.backup_{stamp}_{counter}{db_path.suffix}"
        )
        counter += 1
    shutil.copy2(db_path, backup_path)
    return backup_path


def migrate() -> None:
    if not DB_PATH.exists():
        raise FileNotFoundError(
            f"Database not found: {DB_PATH}\n"
            "Set DATABASE_PATH to your existing SmartSplit database. "
            "This script will not silently create a new database."
        )

    backup_path = backup_database(DB_PATH)
    print(f"Backup created: {backup_path}")

    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row

    try:
        # Enforce foreign keys for this migration connection.
        conn.execute("PRAGMA foreign_keys = ON")
        conn.execute("BEGIN IMMEDIATE")

        required_legacy_tables = {"groups", "expenses", "profile_settings"}
        missing = [name for name in required_legacy_tables if not table_exists(conn, name)]
        if missing:
            raise RuntimeError(
                "Expected existing SmartSplit table(s) missing: " + ", ".join(sorted(missing))
            )

        # New account table. Passwords must be stored as hashes, never plaintext.
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS users (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                email TEXT NOT NULL COLLATE NOCASE UNIQUE,
                password_hash TEXT NOT NULL,
                created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
                is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1))
            )
            """
        )

        # Existing groups remain unclaimed until a deliberate legacy-data decision.
        group_cols = table_columns(conn, "groups")
        if "created_by_user_id" not in group_cols:
            conn.execute(
                "ALTER TABLE groups ADD COLUMN created_by_user_id INTEGER REFERENCES users(id)"
            )
        if "invite_code" not in group_cols:
            conn.execute("ALTER TABLE groups ADD COLUMN invite_code TEXT")
        if "created_at" not in group_cols:
            conn.execute(
                "ALTER TABLE groups ADD COLUMN created_at TEXT "
                "NOT NULL DEFAULT 'legacy-record'"
            )

        conn.execute(
            "CREATE UNIQUE INDEX IF NOT EXISTS ux_groups_invite_code "
            "ON groups(invite_code) WHERE invite_code IS NOT NULL"
        )
        conn.execute(
            "CREATE INDEX IF NOT EXISTS ix_groups_created_by_user "
            "ON groups(created_by_user_id)"
        )

        # Explicit account-to-group membership. A user can join each group once.
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS group_members (
                group_id INTEGER NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
                user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                role TEXT NOT NULL DEFAULT 'member'
                    CHECK (role IN ('owner', 'member')),
                joined_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
                PRIMARY KEY (group_id, user_id)
            )
            """
        )
        conn.execute(
            "CREATE INDEX IF NOT EXISTS ix_group_members_user "
            "ON group_members(user_id, group_id)"
        )

        # Per-account profile data. The old singleton profile_settings table is preserved.
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS user_profiles (
                user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
                name TEXT NOT NULL DEFAULT '',
                upi TEXT NOT NULL DEFAULT '',
                currency TEXT NOT NULL DEFAULT 'inr'
                    CHECK (currency IN ('inr', 'usd', 'eur', 'gbp')),
                reminder INTEGER NOT NULL DEFAULT 0 CHECK (reminder IN (0, 1)),
                photo TEXT
            )
            """
        )

        # Record who created/last edited an expense. Existing records remain attributable
        # only to their legacy group until migration/account ownership is explicitly decided.
        expense_cols = table_columns(conn, "expenses")
        if "created_by_user_id" not in expense_cols:
            conn.execute(
                "ALTER TABLE expenses ADD COLUMN created_by_user_id INTEGER "
                "REFERENCES users(id)"
            )
        if "updated_by_user_id" not in expense_cols:
            conn.execute(
                "ALTER TABLE expenses ADD COLUMN updated_by_user_id INTEGER "
                "REFERENCES users(id)"
            )
        if "created_at" not in expense_cols:
            conn.execute(
                "ALTER TABLE expenses ADD COLUMN created_at TEXT "
                "NOT NULL DEFAULT 'legacy-record'"
            )
        if "updated_at" not in expense_cols:
            conn.execute(
                "ALTER TABLE expenses ADD COLUMN updated_at TEXT "
                "NOT NULL DEFAULT 'legacy-record'"
            )

        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS expense_audit (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                expense_id INTEGER NOT NULL,
                group_id INTEGER NOT NULL,
                actor_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
                action TEXT NOT NULL CHECK (action IN ('created', 'updated', 'deleted')),
                details_json TEXT NOT NULL DEFAULT '{}',
                occurred_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
            )
            """
        )
        conn.execute(
            "CREATE INDEX IF NOT EXISTS ix_expense_audit_group_time "
            "ON expense_audit(group_id, occurred_at)"
        )

        # Settlement table is introduced now so the schema can support the later optimizer.
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS settlements (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                group_id INTEGER NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
                from_user_id INTEGER NOT NULL REFERENCES users(id),
                to_user_id INTEGER NOT NULL REFERENCES users(id),
                amount REAL NOT NULL CHECK (amount > 0),
                status TEXT NOT NULL DEFAULT 'pending'
                    CHECK (status IN ('pending', 'completed', 'cancelled')),
                note TEXT,
                created_by_user_id INTEGER NOT NULL REFERENCES users(id),
                created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
                completed_at TEXT,
                CHECK (from_user_id <> to_user_id)
            )
            """
        )
        conn.execute(
            "CREATE INDEX IF NOT EXISTS ix_settlements_group_status "
            "ON settlements(group_id, status)"
        )

        conn.commit()

        # Report counts only; never print personal profile or expense contents.
        print("Migration completed successfully.")
        for table in (
            "users", "groups", "group_members", "expenses", "user_profiles",
            "profile_settings", "expense_audit", "settlements"
        ):
            count = conn.execute(f'SELECT COUNT(*) FROM "{table}"').fetchone()[0]
            print(f"  {table}: {count} row(s)")
        print("Legacy group ownership and profile assignment were not guessed or changed.")

    except Exception:
        conn.rollback()
        print("Migration failed; database transaction rolled back.")
        print(f"Backup is available at: {backup_path}")
        raise
    finally:
        conn.close()


if __name__ == "__main__":
    migrate()
