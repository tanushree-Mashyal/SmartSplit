// api.js - shared helper for all backend calls
const SMARTSPLIT_API =
    ["localhost", "127.0.0.1"].includes(window.location.hostname)
        ? "http://127.0.0.1:5000/api"
        : "https://YOUR-BACKEND-URL/api";

async function api(path, options = {}) {
    const response = await fetch(SMARTSPLIT_API + path, {
        credentials: "include",              // sends the login cookie
        headers: { "Content-Type": "application/json" },
        ...options,
    });

    let data = {};
    try { data = await response.json(); } catch (e) {}

    if (!response.ok) {
        const onAuthCall = path.startsWith("/auth/");
        if (response.status === 401 && !onAuthCall) {
            window.location.href = "login.html";   // session expired / not logged in
        }
        throw new Error(data.error || "Request failed");
    }
    return data;
}

// Redirect to login if the user isn't logged in
async function requireLogin() {
    try {
        const data = await api("/auth/me");
        return data.user;
    } catch (e) {
        window.location.href = "login.html";
    }
}

// Run the check on every page except the login page
if (!window.location.pathname.endsWith("login.html")) {
    requireLogin();
}

// Add a Logout link to the nav bar automatically
document.addEventListener("DOMContentLoaded", () => {
    const nav = document.querySelector("nav");
    if (!nav || window.location.pathname.endsWith("login.html")) return;

    const link = document.createElement("a");
    link.href = "#";
    link.textContent = "Logout";
    link.addEventListener("click", async (e) => {
        e.preventDefault();
        try { await api("/auth/logout", { method: "POST" }); } catch (err) {}
        window.location.href = "login.html";
    });
    nav.appendChild(link);
});