"""Keep the simulated checkout session in SQLite."""

from contextlib import closing
import json
import sqlite3
from time import time

from .demo_data import fresh_session

SESSION_TTL = 24 * 60 * 60


class SessionStore:
    def __init__(self, database):
        self.database = database
        database.parent.mkdir(parents=True, exist_ok=True)
        with closing(self.connect()) as connection, connection:
            connection.execute(
                """CREATE TABLE IF NOT EXISTS demo_sessions (
                    id TEXT PRIMARY KEY,
                    body TEXT NOT NULL,
                    updated_at INTEGER NOT NULL
                )"""
            )
            connection.execute(
                "CREATE INDEX IF NOT EXISTS demo_sessions_updated ON demo_sessions(updated_at)"
            )

    def connect(self):
        return sqlite3.connect(self.database, timeout=5)

    @staticmethod
    def load(connection, session_id, cutoff):
        row = connection.execute(
            "SELECT body FROM demo_sessions WHERE id = ? AND updated_at > ?",
            (session_id, cutoff),
        ).fetchone()
        return json.loads(row[0]) if row else fresh_session()

    def read(self, session_id):
        with closing(self.connect()) as connection:
            return self.load(connection, session_id, int(time()) - SESSION_TTL)

    def update(self, session_id, action, data):
        with closing(self.connect()) as connection, connection:
            # Serialize the read/check/write so repeated confirmations share one receipt.
            connection.execute("BEGIN IMMEDIATE")
            now = int(time())
            cutoff = now - SESSION_TTL
            state = self.load(connection, session_id, cutoff)
            result = action(state, data)
            connection.execute("DELETE FROM demo_sessions WHERE updated_at <= ?", (cutoff,))
            connection.execute(
                """INSERT INTO demo_sessions (id, body, updated_at) VALUES (?, ?, ?)
                   ON CONFLICT(id) DO UPDATE SET body = excluded.body, updated_at = excluded.updated_at""",
                (session_id, json.dumps(state, ensure_ascii=False), now),
            )
            return result
