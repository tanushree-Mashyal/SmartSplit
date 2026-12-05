
from flask import Flask, jsonify, request, session, send_from_directory, abort
from flask_cors import CORS
from werkzeug.security import generate_password_hash, check_password_hash
from werkzeug.middleware.proxy_fix import ProxyFix
import sqlite3
import json
import re
import os
import math
import secrets
import hashlib
import smtplib
import time
from email.message import EmailMessage
from urllib.parse import urlparse
from pathlib import Path
from datetime import timedelta
from functools import wraps
app = Flask(__name__)

# =========================================================
# CONFIGURATION
# =========================================================

APP_ENV = os.environ.get("APP_ENV", "development").strip().lower()
IS_PRODUCTION = APP_ENV == "production"
secret_key = os.environ.get("SECRET_KEY", "dev-only-change-this-secret")
secure_cookie = os.environ.get(
    "SESSION_COOKIE_SECURE", "true" if IS_PRODUCTION else "false"
).lower() == "true"

if IS_PRODUCTION and (secret_key == "dev-only-change-this-secret" or len(secret_key) < 32):
    raise RuntimeError("Production requires a random SECRET_KEY of at least 32 characters.")
if IS_PRODUCTION and not secure_cookie:
    raise RuntimeError("Production requires SESSION_COOKIE_SECURE=true and HTTPS.")

app.config["SECRET_KEY"] = secret_key
app.config["SESSION_COOKIE_HTTPONLY"] = True
app.config["SESSION_COOKIE_SAMESITE"] = (
    "None" if secure_cookie
    else "Lax"
)
app.config["SESSION_COOKIE_SECURE"] = secure_cookie
app.config["SESSION_COOKIE_NAME"] = "splittrack_session"
app.config["SESSION_COOKIE_PATH"] = "/"
app.config["PERMANENT_SESSION_LIFETIME"] = timedelta(days=30)
app.config["MAX_CONTENT_LENGTH"] = 2 * 1024 * 1024
if os.environ.get("TRUST_PROXY_HEADERS", "false").lower() == "true":
    # Set only when one trusted reverse proxy removes incoming forwarded headers
    # and supplies its own X-Forwarded-* values.
    app.wsgi_app = ProxyFix(app.wsgi_app, x_for=1, x_proto=1, x_host=1)

DEFAULT_ORIGINS = (
    [os.environ["FRONTEND_URL"].strip().rstrip("/")]
    if IS_PRODUCTION and os.environ.get("FRONTEND_URL", "").strip()
    else []
    if IS_PRODUCTION
    else [
        "http://127.0.0.1:5500",
        "http://localhost:5500",
        "https://tanushree-mashyal.github.io",
    ]
)
extra_origins = [
    origin.strip().rstrip("/")
    for origin in os.environ.get("CORS_ALLOWED_ORIGINS", "").split(",")
    if origin.strip()
]
ALLOWED_ORIGINS = list(dict.fromkeys(DEFAULT_ORIGINS + extra_origins))
if IS_PRODUCTION and any(urlparse(origin).scheme != "https" for origin in ALLOWED_ORIGINS):
    raise RuntimeError("Production CORS origins must use HTTPS.")

CORS(
    app,
    resources={
        r"/api/*": {
            "origins": ALLOWED_ORIGINS,
            "methods": ["GET", "POST", "PUT", "DELETE", "OPTIONS"],
            "allow_headers": ["Content-Type"],
            "supports_credentials": True,
        }
    },
)


@app.before_request
def enforce_api_origin():
    if not request.path.startswith("/api/"):
        return None
    if IS_PRODUCTION and not request.is_secure:
        return error("This API only accepts HTTPS requests.", 426)
    if request.method in ("GET", "HEAD", "OPTIONS"):
        return None
    origin = request.headers.get("Origin")
    same_origin = bool(origin) and origin.rstrip("/") == request.host_url.rstrip("/")
    if origin and origin.rstrip("/") not in ALLOWED_ORIGINS and not same_origin:
        return error("Request origin is not allowed.", 403)
    if IS_PRODUCTION and not origin:
        return error("An HTTPS browser origin is required.", 403)


@app.after_request
def add_security_headers(response):
    response.headers.setdefault("X-Content-Type-Options", "nosniff")
    response.headers.setdefault("X-Frame-Options", "DENY")
    response.headers.setdefault("Referrer-Policy", "strict-origin-when-cross-origin")
    response.headers.setdefault("Permissions-Policy", "camera=(), microphone=(), geolocation=()")
    response.headers.setdefault(
        "Content-Security-Policy",
        "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; "
        "img-src 'self' data:; connect-src 'self'; form-action 'self'; "
        "base-uri 'self'; frame-ancestors 'none'",
    )
    if IS_PRODUCTION and request.is_secure:
        response.headers.setdefault("Strict-Transport-Security", "max-age=31536000; includeSubDomains")
    return response

DATABASE_PATH = os.environ.get(
    "DATABASE_PATH",
    str(Path(__file__).resolve().parent / "smartsplit.db"),
)
FRONTEND_DIRECTORY = Path(__file__).resolve().parent.parent


# =========================================================
# DATABASE
# =========================================================

def get_db_connection():
    conn = sqlite3.connect(DATABASE_PATH, timeout=10)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")
    return conn
def login_required(route_function):

    @wraps(route_function)
    def wrapper(*args, **kwargs):

        user_id = session.get("user_id")

        if not user_id:
            return jsonify({
                "error": "Login required"
            }), 401

        conn = get_db_connection()

        try:
            user = conn.execute(
                """
                SELECT id
                FROM users
                WHERE id = ? AND is_active = 1
                """,
                (user_id,)
            ).fetchone()

        finally:
            conn.close()

        if user is None:
            session.clear()

            return jsonify({
                "error": "Invalid session"
            }), 401

        return route_function(*args, **kwargs)

    return wrapper


def create_table():
    """Create legacy tables and add account, invite, and reset-token columns."""
    conn = get_db_connection()
    try:
        conn.execute("""
            CREATE TABLE IF NOT EXISTS groups (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                name TEXT NOT NULL,
                members INTEGER NOT NULL,
                total_expenses REAL DEFAULT 0,
                member_names TEXT NOT NULL DEFAULT '[]'
            )
        """)

        columns = {
            row["name"]
            for row in conn.execute("PRAGMA table_info(groups)").fetchall()
        }
        if "member_names" not in columns:
            conn.execute("""
                ALTER TABLE groups
                ADD COLUMN member_names TEXT NOT NULL DEFAULT '[]'
            """)

        conn.execute("""
            CREATE TABLE IF NOT EXISTS users (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                email TEXT NOT NULL COLLATE NOCASE UNIQUE,
                password_hash TEXT NOT NULL,
                created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
                is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1))
            )
        """)
        columns = {row["name"] for row in conn.execute("PRAGMA table_info(groups)").fetchall()}
        if "created_by_user_id" not in columns:
            conn.execute("ALTER TABLE groups ADD COLUMN created_by_user_id INTEGER REFERENCES users(id)")
        if "invite_code" not in columns:
            conn.execute("ALTER TABLE groups ADD COLUMN invite_code TEXT")
        if "created_at" not in columns:
            conn.execute("ALTER TABLE groups ADD COLUMN created_at TEXT NOT NULL DEFAULT 'legacy-record'")
        if "max_members" not in columns:
            conn.execute("ALTER TABLE groups ADD COLUMN max_members INTEGER NOT NULL DEFAULT 0")
        conn.execute("UPDATE groups SET max_members = members WHERE max_members = 0")
        conn.execute("CREATE UNIQUE INDEX IF NOT EXISTS ux_groups_invite_code ON groups(invite_code) WHERE invite_code IS NOT NULL")
        conn.execute("""
            CREATE TABLE IF NOT EXISTS group_members (
                group_id INTEGER NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
                user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                role TEXT NOT NULL DEFAULT 'member' CHECK (role IN ('owner', 'member')),
                joined_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
                PRIMARY KEY (group_id, user_id)
            )
        """)
        conn.execute("CREATE INDEX IF NOT EXISTS ix_group_members_user ON group_members(user_id, group_id)")
        conn.execute("""
            CREATE TABLE IF NOT EXISTS notifications (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                group_id INTEGER,
                kind TEXT NOT NULL,
                message TEXT NOT NULL,
                created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
                read_at TEXT
            )
        """)
        conn.execute("CREATE INDEX IF NOT EXISTS ix_notifications_user_read ON notifications(user_id, read_at, id)")
        conn.execute("""
            CREATE TABLE IF NOT EXISTS user_profiles (
                user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
                name TEXT NOT NULL DEFAULT '', upi TEXT NOT NULL DEFAULT '',
                currency TEXT NOT NULL DEFAULT 'inr', reminder INTEGER NOT NULL DEFAULT 0, photo TEXT
            )
        """)
        conn.execute("""
            CREATE TABLE IF NOT EXISTS password_reset_tokens (
                token_hash TEXT PRIMARY KEY,
                user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                expires_at INTEGER NOT NULL,
                created_at INTEGER NOT NULL
            )
        """)
        conn.execute("""
            CREATE TABLE IF NOT EXISTS settlements (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                group_id INTEGER NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
                from_user_id INTEGER NOT NULL REFERENCES users(id),
                to_user_id INTEGER NOT NULL REFERENCES users(id),
                amount REAL NOT NULL CHECK (amount > 0),
                status TEXT NOT NULL DEFAULT 'completed'
                    CHECK (status IN ('pending', 'completed', 'cancelled')),
                note TEXT,
                created_by_user_id INTEGER NOT NULL REFERENCES users(id),
                created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
                completed_at TEXT,
                CHECK (from_user_id <> to_user_id)
            )
        """)
        conn.execute("CREATE INDEX IF NOT EXISTS ix_settlements_group_status ON settlements(group_id, status)")

        conn.execute("""
            CREATE TABLE IF NOT EXISTS expenses (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                group_id INTEGER NOT NULL,
                expense_name TEXT NOT NULL,
                amount REAL NOT NULL,
                paid_by TEXT NOT NULL,
                date TEXT NOT NULL,
                category TEXT,
                people TEXT NOT NULL,
                split_method TEXT NOT NULL,
                shares TEXT NOT NULL,
                notes TEXT,
                receipt TEXT
            )
        """)

        conn.execute("""
            CREATE TABLE IF NOT EXISTS profile_settings (
                id INTEGER PRIMARY KEY CHECK (id = 1),
                name TEXT NOT NULL DEFAULT '',
                upi TEXT NOT NULL DEFAULT '',
                currency TEXT NOT NULL DEFAULT 'inr',
                reminder INTEGER NOT NULL DEFAULT 0,
                photo TEXT
            )
        """)
        conn.commit()
    finally:
        conn.close()


def expense_to_dict(row):
    return {
        "id": row["id"],
        "groupId": row["group_id"],
        "expenseName": row["expense_name"],
        "amount": row["amount"],
        "paidBy": row["paid_by"],
        "date": row["date"],
        "category": row["category"],
        "people": json.loads(row["people"]),
        "splitMethod": row["split_method"],
        "shares": json.loads(row["shares"]),
        "notes": row["notes"],
        "receipt": row["receipt"],
    }


def error(message, status=400):
    return jsonify({"error": message}), status


def password_reset_email(email, token):
    host = os.environ.get("SMTP_HOST")
    username = os.environ.get("SMTP_USERNAME")
    password = os.environ.get("SMTP_PASSWORD")
    sender = os.environ.get("SMTP_FROM", username or "")
    if not all((host, username, password, sender)):
        raise RuntimeError("Password reset email is not configured on the server.")

    configured_frontend = os.environ.get("FRONTEND_URL")
    frontend_url = configured_frontend or request.headers.get("Origin", "")
    parsed_frontend = urlparse(frontend_url)
    allowed_origins = {"http://127.0.0.1:5500", "http://localhost:5500",
                       "https://tanushree-mashyal.github.io"}
    if ((configured_frontend and parsed_frontend.scheme not in ("http", "https"))
            or (not configured_frontend and frontend_url not in allowed_origins)):
        raise RuntimeError("Set FRONTEND_URL to the published SplitTrack website URL.")
    reset_url = frontend_url.rstrip("/") + "/reset-password.html?token=" + token
    message = EmailMessage()
    message["Subject"] = "Reset your SplitTrack password"
    message["From"] = sender
    message["To"] = email
    message.set_content(
        "We received a request to reset your SplitTrack password.\n\n"
        f"Use this link within one hour: {reset_url}\n\n"
        "If you did not request this, you can ignore this email."
    )
    with smtplib.SMTP(host, int(os.environ.get("SMTP_PORT", "587")), timeout=15) as smtp:
        smtp.starttls()
        smtp.login(username, password)
        smtp.send_message(message)


def parse_expense(data):
    """Validate and normalize an expense request."""
    if not isinstance(data, dict):
        raise ValueError("Invalid expense data.")

    required = [
        "groupId", "expenseName", "amount", "paidBy",
        "date", "people", "splitMethod", "shares",
    ]
    missing = [field for field in required if field not in data]
    if missing:
        raise ValueError("Missing required fields: " + ", ".join(missing))

    if not isinstance(data["expenseName"], str) or not data["expenseName"].strip():
        raise ValueError("Expense name is required.")
    if not isinstance(data["paidBy"], str) or not data["paidBy"].strip():
        raise ValueError("Paid-by name is required.")
    if not isinstance(data["date"], str) or not data["date"].strip():
        raise ValueError("Expense date is required.")
    if not isinstance(data["splitMethod"], str) or not data["splitMethod"].strip():
        raise ValueError("Split method is required.")
    if (
        not isinstance(data["people"], list)
        or not data["people"]
        or any(not isinstance(person, str) or not person.strip()
               for person in data["people"])
    ):
        raise ValueError("Invalid expense participants.")
    if not isinstance(data["shares"], dict):
        raise ValueError("Invalid expense shares.")

    try:
        group_id = int(data["groupId"])
        amount = float(data["amount"])
    except (ValueError, TypeError, OverflowError):
        raise ValueError("Invalid group ID or amount.")

    if group_id < 1 or not math.isfinite(amount) or amount <= 0:
        raise ValueError("Group ID must be positive and amount must be greater than zero.")

    return {
        "group_id": group_id,
        "expense_name": data["expenseName"].strip(),
        "amount": amount,
        "paid_by": data["paidBy"].strip(),
        "date": data["date"].strip(),
        "category": data.get("category"),
        "people": json.dumps(data["people"]),
        "split_method": data["splitMethod"].strip(),
        "shares": json.dumps(data["shares"]),
        "notes": data.get("notes"),
        "receipt": (
            json.dumps(data["receipt"])
            if isinstance(data.get("receipt"), (dict, list))
            else data.get("receipt")
        ),
    }


def recalculate_group_total(conn, group_id):
    conn.execute("""
        UPDATE groups
        SET total_expenses = (
            SELECT COALESCE(SUM(amount), 0)
            FROM expenses WHERE group_id = ?
        )
        WHERE id = ?
    """, (group_id, group_id))


def is_group_member(conn, group_id, user_id):
    return conn.execute(
        "SELECT 1 FROM group_members WHERE group_id = ? AND user_id = ?",
        (group_id, user_id),
    ).fetchone() is not None


def is_group_owner(conn, group_id, user_id):
    row = conn.execute(
        "SELECT role FROM group_members WHERE group_id = ? AND user_id = ?",
        (group_id, user_id),
    ).fetchone()
    return row is not None and row["role"] == "owner"


def notify_users(conn, user_ids, kind, message, group_id=None):
    conn.executemany(
        "INSERT INTO notifications (user_id, group_id, kind, message) VALUES (?, ?, ?, ?)",
        [(user_id, group_id, kind, message) for user_id in set(user_ids)],
    )


# =========================================================
# HOME
# =========================================================

@app.route("/")
def home():
    return send_from_directory(FRONTEND_DIRECTORY, "index.html")


@app.route("/<path:filename>")
def frontend_file(filename):
    # Serve only the app's public frontend files. In particular, never expose
    # backend source, environment files, or the SQLite database over HTTP.
    if Path(filename).name != filename or Path(filename).suffix.lower() not in {".html", ".js", ".css"}:
        abort(404)
    file_path = FRONTEND_DIRECTORY / filename
    if not file_path.is_file():
        abort(404)
    return send_from_directory(FRONTEND_DIRECTORY, filename)


# =========================================================
# AUTHENTICATION API
# =========================================================

@app.route("/api/auth/register", methods=["POST"])
def register():
    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        return error("Invalid registration data.")

    email = data.get("email")
    password = data.get("password")

    if not isinstance(email, str) or len(email.strip()) > 254:
        return error("Enter a valid email address.")

    email = email.strip().lower()
    if not re.fullmatch(r"[^@\s]+@[^@\s]+\.[^@\s]+", email):
        return error("Enter a valid email address.")

    if not isinstance(password, str) or len(password) < 10 or len(password) > 128:
        return error("Password must be between 10 and 128 characters.")

    password_hash = generate_password_hash(password)
    conn = get_db_connection()

    try:
        conn.execute("""
            INSERT INTO users (email, password_hash)
            VALUES (?, ?)
        """, (email, password_hash))
        conn.commit()

        user = conn.execute(
            "SELECT id, email FROM users WHERE email = ?",
            (email,),
        ).fetchone()

        session.clear()
        session["user_id"] = user["id"]
        session.permanent = True

        return jsonify({
            "message": "Account created successfully.",
            "user": {"id": user["id"], "email": user["email"]},
        }), 201

    except sqlite3.IntegrityError:
        return error("An account with this email may already exist.", 409)
    finally:
        conn.close()


@app.route("/api/auth/login", methods=["POST"])
def login():
    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        return error("Invalid login data.")

    email = data.get("email")
    password = data.get("password")

    if not isinstance(email, str) or not isinstance(password, str):
        return error("Email and password are required.")

    conn = get_db_connection()
    try:
        user = conn.execute("""
            SELECT id, email, password_hash, is_active
            FROM users
            WHERE email = ? COLLATE NOCASE
        """, (email.strip(),)).fetchone()

        if (
            user is None
            or not user["is_active"]
            or not check_password_hash(user["password_hash"], password)
        ):
            return error("Invalid email or password.", 401)

        session.clear()
        session["user_id"] = user["id"]
        session.permanent = True

        return jsonify({
            "message": "Login successful.",
            "user": {"id": user["id"], "email": user["email"]},
        })
    finally:
        conn.close()


@app.route("/api/auth/me", methods=["GET"])
def current_user():
    user_id = session.get("user_id")
    if user_id is None:
        return error("Not logged in.", 401)

    conn = get_db_connection()
    try:
        user = conn.execute("""
            SELECT id, email, is_active
            FROM users WHERE id = ?
        """, (user_id,)).fetchone()

        if user is None or not user["is_active"]:
            session.clear()
            return error("Session is no longer valid.", 401)

        return jsonify({
            "user": {"id": user["id"], "email": user["email"]}
        })
    finally:
        conn.close()


@app.route("/api/notifications", methods=["GET", "POST"])
@login_required
def user_notifications():
    user_id = session["user_id"]
    conn = get_db_connection()
    try:
        if request.method == "POST":
            conn.execute(
                "UPDATE notifications SET read_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') "
                "WHERE user_id = ? AND read_at IS NULL",
                (user_id,),
            )
            conn.commit()
            return jsonify({"message": "Notifications marked as read."})

        rows = conn.execute(
            "SELECT id, group_id, kind, message, created_at, read_at "
            "FROM notifications WHERE user_id = ? ORDER BY id DESC LIMIT 100",
            (user_id,),
        ).fetchall()
        return jsonify([{
            "id": row["id"], "groupId": row["group_id"], "kind": row["kind"],
            "message": row["message"], "createdAt": row["created_at"],
            "readAt": row["read_at"],
        } for row in rows])
    finally:
        conn.close()


@app.route("/api/auth/forgot-password", methods=["POST"])
def forgot_password():
    data = request.get_json(silent=True)
    email = data.get("email") if isinstance(data, dict) else None
    if not isinstance(email, str) or not re.fullmatch(r"[^@\s]+@[^@\s]+\.[^@\s]+", email.strip()):
        return error("Enter a valid email address.")

    if not all(os.environ.get(key) for key in ("SMTP_HOST", "SMTP_USERNAME", "SMTP_PASSWORD")):
        return error("Password reset email is not configured. Set SMTP settings on the server.", 503)

    conn = get_db_connection()
    try:
        user = conn.execute(
            "SELECT id, email FROM users WHERE email = ? COLLATE NOCASE AND is_active = 1",
            (email.strip(),),
        ).fetchone()
        if user is None:
            return jsonify({"message": "If that account exists, a reset link has been emailed."})

        token = secrets.token_urlsafe(32)
        now = int(time.time())
        conn.execute("DELETE FROM password_reset_tokens WHERE user_id = ?", (user["id"],))
        conn.execute(
            "INSERT INTO password_reset_tokens (token_hash, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)",
            (hashlib.sha256(token.encode()).hexdigest(), user["id"], now + 3600, now),
        )
        conn.commit()
        try:
            password_reset_email(user["email"], token)
        except Exception:
            app.logger.exception("Could not send password reset email")
            conn.execute("DELETE FROM password_reset_tokens WHERE token_hash = ?",
                         (hashlib.sha256(token.encode()).hexdigest(),))
            conn.commit()
        return jsonify({"message": "If that account exists, a reset link has been emailed."})
    finally:
        conn.close()


@app.route("/api/auth/reset-password", methods=["POST"])
def reset_password():
    data = request.get_json(silent=True)
    token = data.get("token") if isinstance(data, dict) else None
    password = data.get("password") if isinstance(data, dict) else None
    if not isinstance(token, str) or not isinstance(password, str):
        return error("Reset token and new password are required.")
    if len(password) < 10 or len(password) > 128:
        return error("Password must be between 10 and 128 characters.")

    token_hash = hashlib.sha256(token.encode()).hexdigest()
    conn = get_db_connection()
    try:
        conn.execute("BEGIN IMMEDIATE")
        reset = conn.execute(
            "SELECT user_id FROM password_reset_tokens WHERE token_hash = ? AND expires_at > ?",
            (token_hash, int(time.time())),
        ).fetchone()
        if reset is None:
            return error("This reset link is invalid or expired. Request a new one.", 400)
        conn.execute("UPDATE users SET password_hash = ? WHERE id = ?",
                     (generate_password_hash(password), reset["user_id"]))
        conn.execute("DELETE FROM password_reset_tokens WHERE user_id = ?", (reset["user_id"],))
        conn.commit()
        return jsonify({"message": "Password updated. You can now sign in."})
    finally:
        conn.close()


@app.route("/api/auth/logout", methods=["POST"])
def logout():
    session.clear()
    return jsonify({"message": "Logged out successfully."})


# =========================================================
# PROFILE API — LEGACY SINGLE PROFILE
# =========================================================

@app.route("/api/profile", methods=["GET", "POST"])
@login_required
def profile():
    user_id = session["user_id"]
    conn = get_db_connection()
    try:
        if request.method == "GET":
            row = conn.execute("""
                SELECT name, upi, currency, reminder, photo
                FROM user_profiles WHERE user_id = ?
            """, (user_id,)).fetchone()

            if row is None:
                return jsonify({
                    "name": "", "upi": "", "currency": "inr",
                    "reminder": False, "photo": None,
                })

            return jsonify({
                "name": row["name"],
                "upi": row["upi"],
                "currency": row["currency"],
                "reminder": bool(row["reminder"]),
                "photo": row["photo"],
            })

        data = request.get_json(silent=True)
        if not isinstance(data, dict):
            return error("Invalid profile data.")

        existing = conn.execute("""
            SELECT name, upi, currency, reminder, photo
            FROM user_profiles WHERE user_id = ?
        """, (user_id,)).fetchone()

        current = {
            "name": existing["name"] if existing else "",
            "upi": existing["upi"] if existing else "",
            "currency": existing["currency"] if existing else "inr",
            "reminder": bool(existing["reminder"]) if existing else False,
            "photo": existing["photo"] if existing else None,
        }

        name = data.get("name", current["name"])
        upi = data.get("upi", current["upi"])
        currency = data.get("currency", current["currency"])
        reminder = data.get("reminder", current["reminder"])
        photo = data.get("photo", current["photo"])

        if not isinstance(name, str) or len(name) > 80:
            return error("Invalid profile name.")
        if not isinstance(upi, str):
            return error("Invalid UPI ID.")
        if upi and not re.fullmatch(r"[\w.-]+@[\w.-]+", upi):
            return error("Invalid UPI ID format.")
        if currency not in ("inr", "usd", "eur", "gbp"):
            return error("Unsupported currency.")
        if type(reminder) is not bool:
            return error("Reminder must be true or false.")
        if photo is not None and (
            not isinstance(photo, str)
            or len(photo) > 1_500_000
            or not photo.startswith("data:image/")
        ):
            return error("Invalid profile photo.")

        conn.execute("""
            INSERT INTO user_profiles
                (user_id, name, upi, currency, reminder, photo)
            VALUES (?, ?, ?, ?, ?, ?)
            ON CONFLICT(user_id) DO UPDATE SET
                name = excluded.name,
                upi = excluded.upi,
                currency = excluded.currency,
                reminder = excluded.reminder,
                photo = excluded.photo
        """, (user_id, name.strip(), upi.strip(), currency, int(reminder), photo))
        conn.commit()

        return jsonify({
            "message": "Profile saved successfully.",
            "name": name.strip(),
            "upi": upi.strip(),
            "currency": currency,
            "reminder": reminder,
            "photo": photo,
        })
    finally:
        conn.close()


# =========================================================
# GROUPS API
# =========================================================

@app.route("/api/groups", methods=["GET"])
@login_required
def get_groups():
    conn = get_db_connection()
    try:
        rows = conn.execute("""
            SELECT g.id, g.name, g.members, g.max_members, g.invite_code,
                   g.total_expenses, g.member_names,
                   (SELECT group_concat(u.email, ', ')
                    FROM group_members gm JOIN users u ON u.id = gm.user_id
                    WHERE gm.group_id = g.id) AS account_members,
                   (SELECT role FROM group_members WHERE group_id = g.id AND user_id = ?) AS role
            FROM groups g JOIN group_members mine ON mine.group_id = g.id
            WHERE mine.user_id = ? ORDER BY g.id DESC
        """, (session["user_id"], session["user_id"])).fetchall()

        result = []
        for row in rows:
            try:
                member_names = json.loads(row["member_names"] or "[]")
            except (json.JSONDecodeError, TypeError):
                member_names = []
            member_rows = conn.execute("""
                SELECT COALESCE(NULLIF(TRIM(up.name), ''), 'Name not set') AS display_name
                FROM group_members gm
                JOIN users u ON u.id = gm.user_id
                LEFT JOIN user_profiles up ON up.user_id = u.id
                WHERE gm.group_id = ?
                ORDER BY gm.joined_at, u.id
            """, (row["id"],)).fetchall()
            member_display_names = [member["display_name"] for member in member_rows]

            result.append({
                "id": row["id"],
                "name": row["name"],
                "members": row["members"],
                "max_members": row["max_members"],
                "invite_code": row["invite_code"],
                "member_names": member_names,
                "member_display_names": member_display_names,
                "account_members": (row["account_members"] or "").split(", ") if row["account_members"] else [],
                "role": row["role"],
                "total_expenses": row["total_expenses"] or 0,
            })
        return jsonify(result)
    finally:
        conn.close()


@app.route("/api/groups", methods=["POST"])
@login_required
def create_group():
    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        return error("Invalid request data.")

    name = data.get("name")
    max_members = data.get("maxMembers")

    if not isinstance(name, str) or not name.strip():
        return error("Group name is required.")
    if type(max_members) is not int or not 2 <= max_members <= 100:
        return error("A group must have between 2 and 100 members.")
    owner_id = session["user_id"]
    conn = get_db_connection()
    try:
        creator = conn.execute("SELECT email FROM users WHERE id = ?", (owner_id,)).fetchone()
        invite_code = "".join(
            secrets.choice("ABCDEFGHJKLMNPQRSTUVWXYZ23456789") for _ in range(10)
        )
        cursor = conn.execute(
            "INSERT INTO groups (name, members, max_members, total_expenses, member_names, created_by_user_id, invite_code) "
            "VALUES (?, 1, ?, 0, ?, ?, ?)",
            (name.strip(), max_members, json.dumps([creator["email"]]), owner_id, invite_code),
        )
        group_id = cursor.lastrowid
        conn.execute("INSERT INTO group_members (group_id, user_id, role) VALUES (?, ?, 'owner')", (group_id, owner_id))
        conn.commit()

        return jsonify({
            "id": cursor.lastrowid,
            "name": name.strip(),
            "members": 1,
            "max_members": max_members,
            "member_names": [creator["email"]],
            "invite_code": invite_code,
            "role": "owner",
            "total_expenses": 0,
        }), 201
    finally:
        conn.close()


@app.route("/api/groups/invite/<invite_code>", methods=["GET"])
def preview_group_invite(invite_code):
    conn = get_db_connection()
    try:
        group = conn.execute(
            "SELECT id, name, members, max_members FROM groups WHERE invite_code = ?",
            (invite_code.upper(),),
        ).fetchone()
        if group is None:
            return error("This invite link is invalid.", 404)
        return jsonify({"id": group["id"], "name": group["name"],
                        "members": group["members"], "max_members": group["max_members"],
                        "available": group["members"] < group["max_members"]})
    finally:
        conn.close()


@app.route("/api/groups/invite/<invite_code>/join", methods=["POST"])
@login_required
def join_group_invite(invite_code):
    user_id = session["user_id"]
    conn = get_db_connection()
    try:
        conn.execute("BEGIN IMMEDIATE")
        group = conn.execute(
            "SELECT id, name, members, max_members, member_names FROM groups WHERE invite_code = ?",
            (invite_code.upper(),),
        ).fetchone()
        if group is None:
            return error("This invite link is invalid.", 404)
        if is_group_member(conn, group["id"], user_id):
            return jsonify({"message": "You already joined this group.", "groupId": group["id"]})
        if group["members"] >= group["max_members"]:
            return error("This group is full.", 409)

        user = conn.execute("""
            SELECT u.email, COALESCE(NULLIF(TRIM(up.name), ''), u.email) AS display_name
            FROM users u LEFT JOIN user_profiles up ON up.user_id = u.id
            WHERE u.id = ?
        """, (user_id,)).fetchone()
        names = json.loads(group["member_names"] or "[]")
        names.append(user["email"])
        conn.execute("INSERT INTO group_members (group_id, user_id, role) VALUES (?, ?, 'member')",
                     (group["id"], user_id))
        conn.execute("UPDATE groups SET members = members + 1, member_names = ? WHERE id = ?",
                     (json.dumps(names), group["id"]))
        recipient_rows = conn.execute(
            "SELECT user_id FROM group_members WHERE group_id = ?", (group["id"],)
        ).fetchall()
        notify_users(
            conn,
            [row["user_id"] for row in recipient_rows],
            "member_joined",
            f"{user['display_name']} joined {group['name']}.",
            group["id"],
        )
        conn.commit()
        return jsonify({"message": "You joined the group.", "groupId": group["id"]})
    finally:
        conn.close()


@app.route("/api/groups/<int:group_id>/members", methods=["GET"])
@login_required
def get_group_members(group_id):
    conn = get_db_connection()
    try:
        if not is_group_member(conn, group_id, session["user_id"]):
            return error("Group not found or you are not a member.", 404)
        rows = conn.execute(
            "SELECT u.id, u.email, COALESCE(NULLIF(TRIM(up.name), ''), 'Name not set') AS display_name, "
            "gm.role, gm.joined_at FROM group_members gm "
            "JOIN users u ON u.id = gm.user_id "
            "LEFT JOIN user_profiles up ON up.user_id = u.id "
            "WHERE gm.group_id = ? ORDER BY gm.joined_at",
            (group_id,),
        ).fetchall()
        return jsonify([{
            "id": row["id"], "email": row["email"], "name": row["display_name"],
            "role": row["role"], "joinedAt": row["joined_at"],
        } for row in rows])
    finally:
        conn.close()


@app.route("/api/groups/<int:group_id>", methods=["DELETE"])
@login_required
def delete_group(group_id):
    conn = get_db_connection()
    try:
        group = conn.execute(
            "SELECT id, name FROM groups WHERE id = ?", (group_id,)
        ).fetchone()
        if group is None:
            return error("Group not found.", 404)
        if not is_group_owner(conn, group_id, session["user_id"]):
            return error("Only the group owner can delete this group.", 403)

        member_rows = conn.execute(
            "SELECT user_id FROM group_members WHERE group_id = ?", (group_id,)
        ).fetchall()
        notify_users(
            conn,
            [row["user_id"] for row in member_rows],
            "group_deleted",
            f'The group "{group["name"]}" was deleted by its owner.',
            group_id,
        )
        conn.execute("DELETE FROM expenses WHERE group_id = ?", (group_id,))
        conn.execute("DELETE FROM groups WHERE id = ?", (group_id,))
        conn.commit()
        return jsonify({"message": "Group and its expenses deleted successfully."})
    finally:
        conn.close()


@app.route("/api/groups/<int:group_id>/members/<int:member_user_id>", methods=["DELETE"])
@login_required
def remove_group_member(group_id, member_user_id):
    conn = get_db_connection()
    try:
        if not is_group_owner(conn, group_id, session["user_id"]):
            return error("Only the group owner can remove members.", 403)

        group = conn.execute(
            "SELECT name, member_names, members FROM groups WHERE id = ?", (group_id,)
        ).fetchone()
        member = conn.execute(
            "SELECT u.email, COALESCE(NULLIF(TRIM(up.name), ''), u.email) AS display_name, gm.role "
            "FROM group_members gm "
            "JOIN users u ON u.id = gm.user_id "
            "LEFT JOIN user_profiles up ON up.user_id = u.id "
            "WHERE gm.group_id = ? AND gm.user_id = ?",
            (group_id, member_user_id),
        ).fetchone()
        if group is None or member is None:
            return error("Group member not found.", 404)
        if member["role"] == "owner":
            return error("The group owner cannot be removed from the group.", 400)

        recipient_rows = conn.execute(
            "SELECT user_id FROM group_members WHERE group_id = ?", (group_id,)
        ).fetchall()
        notify_users(
            conn,
            [row["user_id"] for row in recipient_rows],
            "member_removed",
            f'{member["display_name"]} was removed from {group["name"]}.',
            group_id,
        )

        names = json.loads(group["member_names"] or "[]")
        names = [name for name in names if name.lower() != member["email"].lower()]
        conn.execute(
            "DELETE FROM group_members WHERE group_id = ? AND user_id = ?",
            (group_id, member_user_id),
        )
        conn.execute(
            "UPDATE groups SET members = MAX(1, members - 1), member_names = ? WHERE id = ?",
            (json.dumps(names), group_id),
        )
        conn.commit()
        return jsonify({"message": "Member removed and notifications created."})
    finally:
        conn.close()


# =========================================================
# EXPENSES API — LEGACY, NOT YET ACCESS-CONTROLLED
# =========================================================

@app.route("/api/expenses", methods=["POST"])
@login_required
def create_expense():
    data = request.get_json(silent=True)
    try:
        expense = parse_expense(data)
    except ValueError as exc:
        return error(str(exc))

    conn = get_db_connection()
    try:
        if not is_group_member(conn, expense["group_id"], session["user_id"]):
            return error("Group not found or you are not a member.", 404)

        cursor = conn.execute("""
            INSERT INTO expenses (
                group_id, expense_name, amount, paid_by, date, category,
                people, split_method, shares, notes, receipt
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """, tuple(expense.values()))

        recalculate_group_total(conn, expense["group_id"])
        conn.commit()
        return jsonify({
            "message": "Expense saved successfully.",
            "id": cursor.lastrowid,
            "groupId": expense["group_id"],
        }), 201
    finally:
        conn.close()


@app.route("/api/expenses/<int:expense_id>", methods=["PUT"])
@login_required
def update_expense(expense_id):
    data = request.get_json(silent=True)
    try:
        expense = parse_expense(data)
    except ValueError as exc:
        return error(str(exc))

    conn = get_db_connection()
    try:
        existing = conn.execute(
            "SELECT id, group_id FROM expenses WHERE id = ?", (expense_id,)
        ).fetchone()
        if existing is None:
            return error("Expense not found.", 404)
        if not is_group_member(conn, existing["group_id"], session["user_id"]):
            return error("Expense not found or you are not a group member.", 404)

        if not is_group_member(conn, expense["group_id"], session["user_id"]):
            return error("Group not found or you are not a member.", 404)

        old_group_id = existing["group_id"]
        conn.execute("""
            UPDATE expenses SET
                group_id = ?, expense_name = ?, amount = ?, paid_by = ?,
                date = ?, category = ?, people = ?, split_method = ?,
                shares = ?, notes = ?, receipt = ?
            WHERE id = ?
        """, (*expense.values(), expense_id))

        recalculate_group_total(conn, old_group_id)
        if expense["group_id"] != old_group_id:
            recalculate_group_total(conn, expense["group_id"])

        conn.commit()
        return jsonify({
            "message": "Expense updated successfully.",
            "id": expense_id,
            "groupId": expense["group_id"],
        })
    finally:
        conn.close()


@app.route("/api/expenses", methods=["GET"])
@login_required
def get_expenses():
    conn = get_db_connection()
    try:
        rows = conn.execute("""
            SELECT e.id, e.group_id, e.expense_name, e.amount, e.paid_by, e.date,
                   e.category, e.people, e.split_method, e.shares, e.notes, e.receipt
            FROM expenses e JOIN group_members gm ON gm.group_id = e.group_id
            WHERE gm.user_id = ? ORDER BY e.id DESC
        """, (session["user_id"],)).fetchall()

        try:
            return jsonify([expense_to_dict(row) for row in rows])
        except (json.JSONDecodeError, TypeError):
            return error("An expense contains invalid saved JSON data.", 500)
    finally:
        conn.close()


@app.route("/api/expenses/<int:expense_id>", methods=["DELETE"])
@login_required
def delete_expense(expense_id):
    conn = get_db_connection()
    try:
        expense = conn.execute(
            "SELECT id, group_id FROM expenses WHERE id = ?", (expense_id,)
        ).fetchone()
        if expense is None:
            return error("Expense not found.", 404)
        if not is_group_member(conn, expense["group_id"], session["user_id"]):
            return error("Expense not found or you are not a group member.", 404)

        group_id = expense["group_id"]
        conn.execute("DELETE FROM expenses WHERE id = ?", (expense_id,))
        recalculate_group_total(conn, group_id)
        conn.commit()
        return jsonify({"message": "Expense deleted successfully."})
    finally:
        conn.close()


@app.route("/api/settlements", methods=["GET"])
@login_required
def get_settlements():
    conn = get_db_connection()
    try:
        rows = conn.execute("""
            SELECT s.id, s.group_id, s.amount, s.status, s.note, s.created_at,
                   sender.email AS from_email, receiver.email AS to_email
            FROM settlements s
            JOIN group_members gm ON gm.group_id = s.group_id AND gm.user_id = ?
            JOIN users sender ON sender.id = s.from_user_id
            JOIN users receiver ON receiver.id = s.to_user_id
            ORDER BY s.id DESC
        """, (session["user_id"],)).fetchall()
        return jsonify([{
            "id": row["id"], "groupId": row["group_id"],
            "amount": row["amount"], "status": row["status"],
            "note": row["note"], "createdAt": row["created_at"],
            "fromEmail": row["from_email"], "toEmail": row["to_email"],
        } for row in rows])
    finally:
        conn.close()


@app.route("/api/settlements", methods=["POST"])
@login_required
def create_settlements():
    data = request.get_json(silent=True)
    allocations = data.get("allocations") if isinstance(data, dict) else None
    from_email = data.get("fromEmail") if isinstance(data, dict) else None
    to_email = data.get("toEmail") if isinstance(data, dict) else None
    if (not isinstance(allocations, list) or not allocations or len(allocations) > 100
            or not isinstance(from_email, str) or not isinstance(to_email, str)):
        return error("Invalid settlement details.")

    conn = get_db_connection()
    try:
        conn.execute("BEGIN IMMEDIATE")
        users = conn.execute(
            "SELECT id, email FROM users WHERE email COLLATE NOCASE IN (?, ?)",
            (from_email.strip(), to_email.strip()),
        ).fetchall()
        user_by_email = {row["email"].lower(): row["id"] for row in users}
        from_id = user_by_email.get(from_email.strip().lower())
        to_id = user_by_email.get(to_email.strip().lower())
        if from_id is None or to_id is None or from_id == to_id:
            return error("Both people must have accounts and be different people.")

        user_id = session["user_id"]
        if user_id not in (from_id, to_id):
            return error("You can only record a payment involving your account.", 403)
        for allocation in allocations:
            if not isinstance(allocation, dict):
                return error("Invalid settlement allocation.")
            try:
                group_id = int(allocation.get("groupId"))
                amount = float(allocation.get("amount"))
            except (TypeError, ValueError, OverflowError):
                return error("Invalid settlement group or amount.")
            if group_id < 1 or not math.isfinite(amount) or amount <= 0:
                return error("Settlement amounts must be greater than zero.")
            if not is_group_member(conn, group_id, user_id):
                return error("You are not a member of one of these groups.", 403)
            for participant_id in (from_id, to_id):
                if not is_group_member(conn, group_id, participant_id):
                    return error("Both people must belong to each settlement group.")

        note = data.get("note") if isinstance(data.get("note"), str) else None
        for allocation in allocations:
            conn.execute("""
                INSERT INTO settlements (
                    group_id, from_user_id, to_user_id, amount, status,
                    note, created_by_user_id, completed_at
                ) VALUES (?, ?, ?, ?, 'completed', ?, ?, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
            """, (int(allocation["groupId"]), from_id, to_id,
                  float(allocation["amount"]), note, user_id))
        conn.commit()
        return jsonify({"message": "Settlement saved to the database."}), 201
    finally:
        conn.close()


# =========================================================
# START BACKEND
# =========================================================

# Initialize the additive account and membership tables for both `python app.py`
# and WSGI/Flask CLI startup. Existing group data remains unassigned.
create_table()


if __name__ == "__main__":
    # Debug mode is for local development only.
    # Bind on the local network too, so phones on the same Wi-Fi can test the app.
    app.run(
        host=os.environ.get("HOST", "0.0.0.0"),
        debug=os.environ.get("FLASK_DEBUG", "false").lower() == "true",
    )
