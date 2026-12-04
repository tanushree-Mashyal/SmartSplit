// api.js - shared helper for all backend calls
const localFrontend = ["localhost", "127.0.0.1"].includes(window.location.hostname);
const configuredApi = window.SMARTSPLIT_API_URL ||
    (localFrontend ? "http://127.0.0.1:5000/api" : "https://YOUR-BACKEND-URL/api");
const SMARTSPLIT_API = configuredApi.replace(/\/$/, "");
const SMARTSPLIT_API_URL = new URL(SMARTSPLIT_API);
const apiUsesLoopback = ["localhost", "127.0.0.1", "::1"].includes(SMARTSPLIT_API_URL.hostname);

async function api(path, options = {}) {
    if (!apiUsesLoopback && SMARTSPLIT_API_URL.protocol !== "https:") {
        throw new Error("The backend must use HTTPS. Set SMARTSPLIT_API_URL to its HTTPS address.");
    }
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
        throw new Error(data.error || `Request failed (${response.status}) for ${path}`);
    }
    return data;
}

// Redirect to login if the user isn't logged in
async function requireLogin() {
    try {
        const data = await api("/auth/me");
        const previousUserId = localStorage.getItem("smartsplitUserId");
        const currentUserId = String(data.user.id);
        if (previousUserId && previousUserId !== currentUserId) {
            localStorage.removeItem("groups");
            localStorage.removeItem("expenses");
            localStorage.removeItem("settlements");
            localStorage.removeItem("selectedGroupId");
        }
        localStorage.setItem("smartsplitUserId", currentUserId);
        localStorage.setItem("smartsplitUserEmail", data.user.email);
        return data.user;
    } catch (e) {
        window.location.href = "login.html";
    }
}

// Run the check on every page except the login page
const publicPages = [
    "login.html", "join-group.html", "forgot-password.html", "reset-password.html"
];
const currentPage = window.location.pathname.split("/").pop();
if (!publicPages.includes(currentPage)) {
    requireLogin();
}

// Add a Logout link to the nav bar automatically
document.addEventListener("DOMContentLoaded", () => {
    const nav = document.querySelector("nav");
    if (!nav || publicPages.includes(window.location.pathname.split("/").pop())) return;

    const link = document.createElement("a");
    link.href = "#";
    link.textContent = "Logout";
    link.addEventListener("click", async (e) => {
        e.preventDefault();
        try { await api("/auth/logout", { method: "POST" }); } catch (err) {}
        localStorage.removeItem("groups");
        localStorage.removeItem("expenses");
        localStorage.removeItem("settlements");
        localStorage.removeItem("selectedGroupId");
        localStorage.removeItem("smartsplitUserId");
        localStorage.removeItem("smartsplitUserEmail");
        window.location.href = "login.html";
    });
    nav.appendChild(link);
});
