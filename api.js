// api.js - shared helper for all backend calls
const localFrontend = ["localhost", "127.0.0.1"].includes(window.location.hostname);
// Production serves the frontend and API from one HTTPS origin, so both phones
// use the same website and the same backend automatically.
const configuredApi = window.SMARTSPLIT_API_URL ||
    (localFrontend ? "http://127.0.0.1:5000/api" : `${window.location.origin}/api`);
const SMARTSPLIT_API = configuredApi.replace(/\/$/, "");
let SMARTSPLIT_API_URL;
try {
    SMARTSPLIT_API_URL = new URL(SMARTSPLIT_API);
} catch (e) {
    throw new Error("Invalid backend URL. Set SMARTSPLIT_API_URL to your backend's /api address.");
}
const apiUsesLoopback = ["localhost", "127.0.0.1", "::1"].includes(SMARTSPLIT_API_URL.hostname);
const privateIpv4Host = /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(window.location.hostname);
const sameOriginLocalHttp = window.location.protocol === "http:" &&
    privateIpv4Host && SMARTSPLIT_API_URL.origin === window.location.origin;

function shareInviteOnWhatsApp(groupName, inviteUrl) {
    const message = `Join my SmartSplit group "${groupName}" using this invite link: ${inviteUrl}`;
    const whatsappUrl = `https://wa.me/?text=${encodeURIComponent(message)}`;
    window.open(whatsappUrl, "_blank", "noopener,noreferrer");
}

async function api(path, options = {}) {
    if (!apiUsesLoopback && !sameOriginLocalHttp && SMARTSPLIT_API_URL.protocol !== "https:") {
        throw new Error("The backend must use HTTPS. Set SMARTSPLIT_API_URL to its HTTPS address.");
    }
    let response;
    try {
        response = await fetch(SMARTSPLIT_API + path, {
            credentials: "include",              // sends the login cookie
            headers: { "Content-Type": "application/json" },
            ...options,
        });
    } catch (e) {
        throw new Error(`Cannot reach the SmartSplit backend at ${SMARTSPLIT_API}. Check that it is running and that its CORS_ALLOWED_ORIGINS includes this website.`);
    }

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
