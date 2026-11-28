
from flask import Flask, jsonify, request, session
from flask_cors import CORS
from werkzeug.security import generate_password_hash, check_password_hash
import sqlite3
import json
import re
import os
import math
from pathlib import Path
from datetime import timedelta
from functools import wraps
app = Flask(__name__)

# =========================================================
# CONFIGURATION
# =========================================================

app.config["SECRET_KEY"] = os.environ.get("SECRET_KEY", "dev-only-change-this-secret")
app.config["SESSION_COOKIE_HTTPONLY"] = True
app.config["SESSION_COOKIE_SAMESITE"] = (
    "None" if os.environ.get("SESSION_COOKIE_SECURE", "false").lower() == "true"
    else "Lax"
)
app.config["SESSION_COOKIE_SECURE"] = (
    os.environ.get("SESSION_COOKIE_SECURE", "false").lower() == "true"
)
app.config["PERMANENT_SESSION_LIFETIME"] = timedelta(days=7)
app.config["MAX_CONTENT_LENGTH"] = 2 * 1024 * 1024

CORS(
    app,
    resources={
        r"/api/*": {
            "origins": [
                "http://127.0.0.1:5500",
                "http://localhost:5500",
                "https://tanushree-mashyal.github.io",
            ],
            "methods": ["GET", "POST", "PUT", "DELETE", "OPTIONS"],
            "allow_headers": ["Content-Type"],
            "supports_credentials": True,
        }
    },
)

DATABASE_PATH = os.environ.get(
    "DATABASE_PATH",
    str(Path(__file__).resolve().parent / "smartsplit.db"),
)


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
    """Create legacy tables if missing. Run the migration script separately."""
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


# =========================================================
# HOME
# =========================================================

@app.route("/")
def home():
    return "SmartSplit Backend is Running!"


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


@app.route("/api/auth/logout", methods=["POST"])
def logout():
    session.clear()
    return jsonify({"message": "Logged out successfully."})


# =========================================================
# PROFILE API — LEGACY SINGLE PROFILE
# =========================================================

@app.route("/api/profile", methods=["GET", "POST"])
def profile():
    conn = get_db_connection()
    try:
        if request.method == "GET":
            row = conn.execute("""
                SELECT name, upi, currency, reminder, photo
                FROM profile_settings WHERE id = 1
            """).fetchone()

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
            FROM profile_settings WHERE id = 1
        """).fetchone()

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
            INSERT INTO profile_settings
                (id, name, upi, currency, reminder, photo)
            VALUES (1, ?, ?, ?, ?, ?)
            ON CONFLICT(id) DO UPDATE SET
                name = excluded.name,
                upi = excluded.upi,
                currency = excluded.currency,
                reminder = excluded.reminder,
                photo = excluded.photo
        """, (name.strip(), upi.strip(), currency, int(reminder), photo))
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
# GROUPS API — LEGACY, NOT YET ACCESS-CONTROLLED
# =========================================================

@app.route("/api/groups", methods=["GET"])
@login_required
def get_groups():
    conn = get_db_connection()
    try:
        rows = conn.execute("""
            SELECT id, name, members, total_expenses, member_names
            FROM groups ORDER BY id DESC
        """).fetchall()

        result = []
        for row in rows:
            try:
                member_names = json.loads(row["member_names"] or "[]")
            except (json.JSONDecodeError, TypeError):
                member_names = []

            result.append({
                "id": row["id"],
                "name": row["name"],
                "members": row["members"],
                "member_names": member_names,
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
    members = data.get("members")
    member_names = data.get("memberNames")

    if not isinstance(name, str) or not name.strip():
        return error("Group name is required.")
    if type(members) is not int or members < 1:
        return error("Invalid member count.")
    if (
        not isinstance(member_names, list)
        or len(member_names) != members
        or any(not isinstance(member, str) or not member.strip()
               for member in member_names)
    ):
        return error("Enter all member names.")

    cleaned_names = [member.strip() for member in member_names]
    conn = get_db_connection()
    try:
        cursor = conn.execute("""
            INSERT INTO groups (name, members, total_expenses, member_names)
            VALUES (?, ?, 0, ?)
        """, (name.strip(), members, json.dumps(cleaned_names)))
        conn.commit()

        return jsonify({
            "id": cursor.lastrowid,
            "name": name.strip(),
            "members": members,
            "member_names": cleaned_names,
            "total_expenses": 0,
        }), 201
    finally:
        conn.close()


@app.route("/api/groups/<int:group_id>", methods=["DELETE"])
@login_required
def delete_group(group_id):
    conn = get_db_connection()
    try:
        group = conn.execute(
            "SELECT id FROM groups WHERE id = ?", (group_id,)
        ).fetchone()
        if group is None:
            return error("Group not found.", 404)

        conn.execute("DELETE FROM expenses WHERE group_id = ?", (group_id,))
        conn.execute("DELETE FROM groups WHERE id = ?", (group_id,))
        conn.commit()
        return jsonify({"message": "Group and its expenses deleted successfully."})
    finally:
        conn.close()


# =========================================================
# EXPENSES API — LEGACY, NOT YET ACCESS-CONTROLLED
# =========================================================

@app.route("/api/expenses", methods=["POST"])
def create_expense():
    data = request.get_json(silent=True)
    try:
        expense = parse_expense(data)
    except ValueError as exc:
        return error(str(exc))

    conn = get_db_connection()
    try:
        if conn.execute(
            "SELECT id FROM groups WHERE id = ?", (expense["group_id"],)
        ).fetchone() is None:
            return error("Group not found.", 404)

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

        if conn.execute(
            "SELECT id FROM groups WHERE id = ?", (expense["group_id"],)
        ).fetchone() is None:
            return error("Group not found.", 404)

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
def get_expenses():
    conn = get_db_connection()
    try:
        rows = conn.execute("""
            SELECT id, group_id, expense_name, amount, paid_by, date,
                   category, people, split_method, shares, notes, receipt
            FROM expenses ORDER BY id DESC
        """).fetchall()

        try:
            return jsonify([expense_to_dict(row) for row in rows])
        except (json.JSONDecodeError, TypeError):
            return error("An expense contains invalid saved JSON data.", 500)
    finally:
        conn.close()


@app.route("/api/expenses/<int:expense_id>", methods=["DELETE"])
def delete_expense(expense_id):
    conn = get_db_connection()
    try:
        expense = conn.execute(
            "SELECT id, group_id FROM expenses WHERE id = ?", (expense_id,)
        ).fetchone()
        if expense is None:
            return error("Expense not found.", 404)

        group_id = expense["group_id"]
        conn.execute("DELETE FROM expenses WHERE id = ?", (expense_id,))
        recalculate_group_total(conn, group_id)
        conn.commit()
        return jsonify({"message": "Expense deleted successfully."})
    finally:
        conn.close()


# =========================================================
# START BACKEND
# =========================================================

if __name__ == "__main__":
    create_table()
    # Debug mode is for local development only.
    app.run(debug=os.environ.get("FLASK_DEBUG", "false").lower() == "true")
