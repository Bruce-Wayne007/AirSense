"""Apply SQL migrations in database/migrations to DATABASE_URL.

Usage:  DATABASE_URL=postgres://... python database/migrate.py [--status]
Works against local Postgres and Neon. Each file runs once and is recorded in
schema_migrations, so this is safe to run on every deploy.
"""
from __future__ import annotations

import os
import sys
from pathlib import Path

import psycopg

ROOT = Path(__file__).resolve().parent
MIGRATIONS = ROOT / "migrations"
DATABASE_URL = os.environ.get("DATABASE_URL", "postgresql://postgres:postgres@localhost:5432/airsense")


def main() -> int:
    files = sorted(MIGRATIONS.glob("*.sql"))
    with psycopg.connect(DATABASE_URL) as conn:
        with conn.cursor() as cur:
            cur.execute("""CREATE TABLE IF NOT EXISTS schema_migrations (
                             version text PRIMARY KEY,
                             applied_at timestamptz NOT NULL DEFAULT now())""")
            conn.commit()
            cur.execute("SELECT version FROM schema_migrations")
            done = {r[0] for r in cur.fetchall()}

        if "--status" in sys.argv:
            for f in files:
                print(("applied " if f.name in done else "pending ") + f.name)
            return 0

        for f in files:
            if f.name in done:
                print(f"skip   {f.name}")
                continue
            print(f"apply  {f.name}")
            sql = f.read_text()
            with conn.cursor() as cur:
                cur.execute(sql)
                cur.execute("INSERT INTO schema_migrations (version) VALUES (%s)", (f.name,))
            conn.commit()
    print("migrations up to date")
    return 0


if __name__ == "__main__":
    sys.exit(main())
