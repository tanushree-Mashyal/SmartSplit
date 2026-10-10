
from flask import Flask, jsonify, request
from flask_cors import CORS
import sqlite3
import json
import re

app = Flask(__name__)

# Allow requests from your frontend
CORS(
    app,
    resources={
        r"/api/*": {
            "origins": [
                "http://127.0.0.1:5500",
                "http://localhost:5500"
            ],
            "methods": ["GET", "POST", "DELETE", "OPTIONS"],
            "allow_headers": ["Content-Type"]
        }
    }
)


# ===============================
# DATABASE CONNECTION
# ===============================

def get_db_connection():
    connection = sqlite3.connect("smartsplit.db")
    connection.row_factory = sqlite3.Row
    return connection


# ===============================
# CREATE DATABASE TABLES
# ===============================

def create_table():
    connection = get_db_connection()

    connection.execute("""
        CREATE TABLE IF NOT EXISTS groups (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            name TEXT NOT NULL,
            members INTEGER NOT NULL,
            total_expenses REAL DEFAULT 0
        )
    """)

    connection.execute("""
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

    # Profile settings
    # ID 1 is a temporary single shared profile.
    connection.execute("""
        CREATE TABLE IF NOT EXISTS profile_settings (
            id INTEGER PRIMARY KEY CHECK (id = 1),
            name TEXT NOT NULL DEFAULT '',
            upi TEXT NOT NULL DEFAULT '',
            currency TEXT NOT NULL DEFAULT 'inr',
            reminder INTEGER NOT NULL DEFAULT 0,
            photo TEXT
        )
    """)

    connection.commit()
    connection.close()


# ===============================
# HOME
# ===============================

@app.route("/")
def home():
    return "SmartSplit Backend is Running!"


# ===============================
# GET PROFILE
# ===============================

@app.route("/api/profile", methods=["GET"])
def get_profile():
    connection = get_db_connection()

    try:
        profile = connection.execute(
            "SELECT * FROM profile_settings WHERE id = 1"
        ).fetchone()

        if profile is None:
            return jsonify({
                "name": "",
                "upi": "",
                "currency": "inr",
                "reminder": False,
                "photo": None
            }), 200

        return jsonify({
            "name": profile["name"],
            "upi": profile["upi"],
            "currency": profile["currency"],
            "reminder": bool(profile["reminder"]),
            "photo": profile["photo"]
        }), 200

    finally:
        connection.close()


# ===============================
# SAVE PROFILE
# ===============================

@app.route("/api/profile", methods=["POST"])
def save_profile():
    data = request.get_json(silent=True)

    if not isinstance(data, dict):
        return jsonify({
            "error": "Valid profile data is required"
        }), 400

    connection = get_db_connection()

    try:
        # Preserve saved values if a field is omitted.
        existing = connection.execute(
            "SELECT * FROM profile_settings WHERE id = 1"
        ).fetchone()

        current = {
            "name": existing["name"] if existing else "",
            "upi": existing["upi"] if existing else "",
            "currency": existing["currency"] if existing else "inr",
            "reminder": bool(existing["reminder"]) if existing else False,
            "photo": existing["photo"] if existing else None
        }

        profile = {
            "name": data.get("name", current["name"]),
            "upi": data.get("upi", current["upi"]),
            "currency": data.get("currency", current["currency"]),
            "reminder": data.get("reminder", current["reminder"]),
            "photo": data.get("photo", current["photo"])
        }

        # Validate name
        if not isinstance(profile["name"], str):
            return jsonify({"error": "Name must be text"}), 400

        profile["name"] = profile["name"].strip()

        if len(profile["name"]) > 80:
            return jsonify({"error": "Name is too long"}), 400

        # Validate UPI ID format
        if not isinstance(profile["upi"], str):
            return jsonify({"error": "UPI ID must be text"}), 400

        profile["upi"] = profile["upi"].strip()

        if profile["upi"] and not re.fullmatch(
            r"[\w.-]+@[\w.-]+",
            profile["upi"]
        ):
            return jsonify({"error": "Invalid UPI ID format"}), 400

        # Validate currency
        allowed_currencies = {"inr", "usd", "eur", "gbp"}

        if profile["currency"] not in allowed_currencies:
            return jsonify({"error": "Unsupported currency"}), 400

        # Validate reminder preference
        if not isinstance(profile["reminder"], bool):
            return jsonify({
                "error": "Reminder must be true or false"
            }), 400

        # Validate photo
        photo = profile["photo"]

        if photo is not None:
            if not isinstance(photo, str):
                return jsonify({"error": "Invalid photo data"}), 400

            if not photo.startswith("data:image/"):
                return jsonify({
                    "error": "Photo must be an image data URL"
                }), 400

            # Limit stored image data to approximately 1.5 MB.
            if len(photo) > 1_500_000:
                return jsonify({
                    "error": "Photo is too large"
                }), 400

        connection.execute("""
            INSERT INTO profile_settings (
                id, name, upi, currency, reminder, photo
            )
            VALUES (1, ?, ?, ?, ?, ?)
            ON CONFLICT(id) DO UPDATE SET
                name = excluded.name,
                upi = excluded.upi,
                currency = excluded.currency,
                reminder = excluded.reminder,
                photo = excluded.photo
        """, (
            profile["name"],
            profile["upi"],
            profile["currency"],
            int(profile["reminder"]),
            profile["photo"]
        ))

        connection.commit()

        return jsonify({
            "message": "Profile saved successfully",
            **profile
        }), 200

    finally:
        connection.close()


# ===============================
# GET GROUPS
# ===============================

@app.route("/api/groups", methods=["GET"])
def get_groups():
    connection = get_db_connection()

    groups = connection.execute(
        "SELECT * FROM groups"
    ).fetchall()

    connection.close()

    groups_list = []

    for group in groups:
        groups_list.append({
            "id": group["id"],
            "name": group["name"],
            "members": group["members"],
            "total_expenses": group["total_expenses"]
        })

    return jsonify(groups_list)


# ===============================
# ADD GROUP
# ===============================

@app.route("/api/groups", methods=["POST"])
def add_group():
    data = request.get_json()

    if not data:
        return jsonify({"error": "No group data provided"}), 400

    if "name" not in data or "members" not in data:
        return jsonify({
            "error": "Name and members are required"
        }), 400

    connection = get_db_connection()

    cursor = connection.execute(
        """
        INSERT INTO groups (name, members)
        VALUES (?, ?)
        """,
        (data["name"], data["members"])
    )

    connection.commit()
    group_id = cursor.lastrowid
    connection.close()

    return jsonify({
        "message": "Group saved successfully",
        "id": group_id,
        "name": data["name"],
        "members": data["members"]
    }), 201


# ===============================
# DELETE GROUP
# ===============================

@app.route("/api/groups/<int:group_id>", methods=["DELETE"])
def delete_group(group_id):
    connection = get_db_connection()

    cursor = connection.execute(
        "DELETE FROM groups WHERE id = ?",
        (group_id,)
    )

    connection.commit()
    deleted = cursor.rowcount
    connection.close()

    if deleted == 0:
        return jsonify({"error": "Group not found"}), 404

    return jsonify({
        "message": "Group deleted successfully",
        "id": group_id
    }), 200


# ===============================
# ADD EXPENSE
# ===============================

@app.route("/api/expenses", methods=["POST"])
def add_expense():
    data = request.get_json()

    if not data:
        return jsonify({"error": "No expense data provided"}), 400

    required_fields = [
        "groupId",
        "expenseName",
        "amount",
        "paidBy",
        "date",
        "people",
        "splitMethod",
        "shares"
    ]

    for field in required_fields:
        if field not in data:
            return jsonify({
                "error": f"Missing field: {field}"
            }), 400

    try:
        amount = float(data["amount"])
        group_id = int(data["groupId"])

        if amount <= 0:
            return jsonify({
                "error": "Amount must be positive"
            }), 400

        if not isinstance(data["people"], list):
            return jsonify({
                "error": "People must be a list"
            }), 400

        if not isinstance(data["shares"], dict):
            return jsonify({
                "error": "Shares must be an object"
            }), 400

        connection = get_db_connection()

        group = connection.execute(
            "SELECT id FROM groups WHERE id = ?",
            (group_id,)
        ).fetchone()

        if group is None:
            connection.close()
            return jsonify({"error": "Group not found"}), 404

        cursor = connection.execute(
            """
            INSERT INTO expenses (
                group_id,
                expense_name,
                amount,
                paid_by,
                date,
                category,
                people,
                split_method,
                shares,
                notes,
                receipt
            )
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                group_id,
                data["expenseName"],
                amount,
                data["paidBy"],
                data["date"],
                data.get("category", ""),
                json.dumps(data["people"]),
                data["splitMethod"],
                json.dumps(data["shares"]),
                data.get("notes", ""),
                json.dumps(data["receipt"])
                if data.get("receipt") is not None
                else None
            )
        )

        expense_id = cursor.lastrowid

        connection.execute(
            """
            UPDATE groups
            SET total_expenses = (
                SELECT COALESCE(SUM(amount), 0)
                FROM expenses
                WHERE group_id = ?
            )
            WHERE id = ?
            """,
            (group_id, group_id)
        )

        connection.commit()
        connection.close()

        return jsonify({
            "message": "Expense saved successfully",
            "id": expense_id,
            "groupId": group_id,
            "expenseName": data["expenseName"],
            "amount": amount
        }), 201

    except (ValueError, TypeError):
        return jsonify({
            "error": "Invalid expense data"
        }), 400


# ===============================
# GET EXPENSES
# ===============================

@app.route("/api/expenses", methods=["GET"])
def get_expenses():
    connection = get_db_connection()

    expenses = connection.execute(
        "SELECT * FROM expenses ORDER BY id DESC"
    ).fetchall()

    connection.close()

    expenses_list = []

    for expense in expenses:
        expenses_list.append({
            "id": expense["id"],
            "groupId": expense["group_id"],
            "expenseName": expense["expense_name"],
            "amount": expense["amount"],
            "paidBy": expense["paid_by"],
            "date": expense["date"],
            "category": expense["category"],
            "people": json.loads(expense["people"]),
            "splitMethod": expense["split_method"],
            "shares": json.loads(expense["shares"]),
            "notes": expense["notes"],
            "receipt": json.loads(expense["receipt"])
                if expense["receipt"] else None
        })

    return jsonify(expenses_list), 200


# ===============================
# DELETE EXPENSE
# ===============================

@app.route("/api/expenses/<int:expense_id>", methods=["DELETE"])
def delete_expense(expense_id):
    connection = get_db_connection()

    expense = connection.execute(
        "SELECT group_id FROM expenses WHERE id = ?",
        (expense_id,)
    ).fetchone()

    if expense is None:
        connection.close()
        return jsonify({"error": "Expense not found"}), 404

    group_id = expense["group_id"]

    connection.execute(
        "DELETE FROM expenses WHERE id = ?",
        (expense_id,)
    )

    connection.execute(
        """
        UPDATE groups
        SET total_expenses = (
            SELECT COALESCE(SUM(amount), 0)
            FROM expenses
            WHERE group_id = ?
        )
        WHERE id = ?
        """,
        (group_id, group_id)
    )

    connection.commit()
    connection.close()

    return jsonify({
        "message": "Expense deleted successfully",
        "id": expense_id
    }), 200


# ===============================
# START SERVER
# ===============================

if __name__ == "__main__":
    create_table()
    app.run(debug=True)
