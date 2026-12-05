# SmartSplit

SmartSplit is a shared expense tracking website. It has account registration and login, private groups, invite links, shared expenses, balances, and settlements. The Flask server serves both the website and its API, so phones use one HTTPS address and group data is stored in the server database rather than only on one phone.

Invite sharing uses the phone or browser's share sheet, with a copy-link fallback. Membership and group deletion notices appear in the signed-in app. When payment reminders are enabled in Profile, the Settlements page alerts about an unpaid balance 48 hours after the expense date while that page is open. These are in-app alerts, not push notifications delivered while the browser is closed.

## Run locally

Install Python and the dependencies, then start the server from the project folder:

```powershell
python -m pip install -r backend/requirements.txt
python backend/app.py
```

Open `http://127.0.0.1:5000` in a browser. The local SQLite database is created at `backend/smartsplit.db`. The server listens on your Wi-Fi network as well, so another phone on the same Wi-Fi can open `http://<computer-ip>:5000`. Sign-in stays active for 30 days unless you log out or clear browser cookies.

## Publish as one website

Deploy this repository to a Python host that supports Flask/Gunicorn and persistent disk storage. Use this start command:

```text
gunicorn --chdir backend app:app
```

Configure these server environment variables:

```text
APP_ENV=production
SECRET_KEY=<a random secret with at least 32 characters>
SESSION_COOKIE_SECURE=true
DATABASE_PATH=<path on the host's persistent disk>/smartsplit.db
FRONTEND_URL=https://smartsplit.com
CORS_ALLOWED_ORIGINS=https://smartsplit.com,https://www.smartsplit.com
```

Attach a persistent disk and point `DATABASE_PATH` to it. Without persistent storage, accounts and expenses can disappear when the host restarts or redeploys. Keep the SQLite file outside the publicly served website files. The host must provide HTTPS; Flask's development server is only for local use.

To use the `smartsplit.com` address, register/own that domain, add it as a custom domain in the hosting provider, and set the DNS records the provider gives you. These steps require access to the domain registrar and hosting account. If using only one domain spelling, set `FRONTEND_URL` and `CORS_ALLOWED_ORIGINS` to that exact HTTPS origin.

After deployment, open the website on both phones. Create an account on one phone, make a group, and share its invite link with the other phone. The second person creates an account or logs in, opens the link, and joins. Both accounts then see expenses recorded in that group.

## Password reset email (optional)

Configure `SMTP_HOST`, `SMTP_PORT`, `SMTP_USERNAME`, `SMTP_PASSWORD`, and `SMTP_FROM` on the server. For Gmail, use an App Password. Never put mail credentials in frontend JavaScript.

## Security settings

Production requires a random `SECRET_KEY`, secure session cookies, HTTPS, and exact HTTPS website origins in `CORS_ALLOWED_ORIGINS`. When the host terminates HTTPS at its trusted proxy and replaces forwarded headers, set `TRUST_PROXY_HEADERS=true` so Flask can verify browser requests arrived over HTTPS. The app only serves `.html`, `.js`, and `.css` frontend files; backend source and database files are not public routes.
