SmartSplit

SmartSplit is a web-based expense management application that
helps groups track shared expenses, split bills, manage balances 
and simplify settlements.

Features

- Create and manage groups
- Add group members
- Add and split expenses
- Track individual balances
- Manage settlements
- Persistent data using LocalStorage
- Connected pages for managing group expenses

Tech Stack

Frontend: HTML, CSS, JavaScript
Data Storage: LocalStorage
Backend: Python, Flask (in development)
Database: SQLite, SQL (planned)
Tools: VS Code, Git, GitHub

How It Works

User
  ↓
SmartSplit Frontend
  ↓
HTML + CSS + JavaScript
  ↓
LocalStorage

The project is currently being extended with a Flask backend and will gradually move toward database-backed storage.

Account-based groups

Groups are private to their account members. Create a group with a member limit, then share its invite link or code. Invitees can open the link, create an account or log in, and join while seats are available. Group members can view and manage that group's expenses, and only the owner can delete the group. A person who is not a member cannot access the group's records through the API.

Password reset emails require SMTP settings on the backend. For Gmail, use an App Password rather than your normal Gmail password, then configure `SMTP_HOST=smtp.gmail.com`, `SMTP_PORT=587`, `SMTP_USERNAME`, `SMTP_PASSWORD`, `SMTP_FROM`, and `FRONTEND_URL`. Keep these values in the server environment; do not put them in frontend JavaScript. `FRONTEND_URL` should be the URL where the static site is hosted.

The Flask app creates the account and membership tables on startup. For an existing database, the optional additive migration also prepares audit and settlement tables and makes a timestamped backup:

```powershell
python smartsplit_schema_migration.py
python app.py
```

The migration preserves legacy groups but leaves them unassigned. They will not appear in any account until assigned deliberately. Existing legacy singleton profile settings are preserved; new account profiles are stored separately.

HTTPS and production security

Local development can use HTTP on `localhost`; loopback traffic is not exposed to the network. A deployed frontend must call the backend over HTTPS. Set the deployed API address in `api.js` as an HTTPS URL (or set `window.SMARTSPLIT_API_URL` before loading it). The frontend rejects remote HTTP API addresses to prevent mixed-content requests.

For the backend host, set `APP_ENV=production`, `SESSION_COOKIE_SECURE=true`, a random `SECRET_KEY` of at least 32 characters, and `CORS_ALLOWED_ORIGINS` to the exact HTTPS website origin(s), comma-separated. The app refuses to start in production with an insecure cookie or development secret and rejects non-HTTPS API requests. Terminate TLS at the hosting provider or a reverse proxy and run Flask behind that HTTPS endpoint; the Flask development server itself does not provide public TLS. If one trusted reverse proxy terminates TLS, set `TRUST_PROXY_HEADERS=true` only when it replaces client-supplied forwarded headers.

Development Roadmap

- Flask REST API
- Frontend–backend integration
- SQLite database
- User authentication
- Multi-user groups
- UPI / payment integration
- Deployment
- Mobile application

What I'm Learning

Through SmartSplit, I am gaining hands-on experience with:

- Web development
- JavaScript
- Python & Flask
- REST APIs
- SQL & databases
- Git & GitHub
- Full-stack development

Project Status

Active Development

SmartSplit currently has a functional frontend with LocalStorage. Backend development with Flask is the next stage.

Future Vision

The goal is to evolve SmartSplit into a full-stack, multi-user expense management platform with database storage,
authentication, payment integration, and eventually a mobile application.

Author

Tanushree Mashyal

GitHub · LinkedIn
