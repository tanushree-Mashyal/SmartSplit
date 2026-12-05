let mode = "login";   // "login" or "register"

const emailInput = document.getElementById("email");
const passwordInput = document.getElementById("password");
const showPasswordInput = document.getElementById("showPassword");
const submitBtn = document.getElementById("submitBtn");
const message = document.getElementById("message");
const formTitle = document.getElementById("formTitle");
const toggleText = document.getElementById("toggleText");
const toggleLink = document.getElementById("toggleLink");

showPasswordInput.addEventListener("change", () => {
    passwordInput.type = showPasswordInput.checked ? "text" : "password";
});

const inviteCode = new URLSearchParams(window.location.search).get("invite");

// If already logged in, continue to the invite when one is pending.
api("/auth/me").then(() => {
    window.location.href = inviteCode
        ? `join-group.html?code=${encodeURIComponent(inviteCode)}`
        : "index.html";
}).catch(() => {});

toggleLink.addEventListener("click", (e) => {
    e.preventDefault();
    mode = mode === "login" ? "register" : "login";
    message.textContent = "";

    if (mode === "login") {
        formTitle.textContent = "Login to your account";
        submitBtn.textContent = "Login";
        toggleText.textContent = "New here?";
        toggleLink.textContent = "Create an account";
    } else {
        formTitle.textContent = "Create your account";
        submitBtn.textContent = "Register";
        toggleText.textContent = "Already have an account?";
        toggleLink.textContent = "Login";
    }
});

submitBtn.addEventListener("click", async () => {
    const email = emailInput.value.trim();
    const password = passwordInput.value;

    if (!email || !password) {
        message.textContent = "Enter email and password.";
        return;
    }

    submitBtn.disabled = true;
    message.textContent = "";

    try {
        const path = mode === "login" ? "/auth/login" : "/auth/register";
        const authResult = await api(path, {
            method: "POST",
            body: JSON.stringify({ email, password }),
        });
        const previousUserId = localStorage.getItem("smartsplitUserId");
        const currentUserId = String(authResult.user.id);
        if (previousUserId && previousUserId !== currentUserId) {
            localStorage.removeItem("groups");
            localStorage.removeItem("expenses");
            localStorage.removeItem("settlements");
            localStorage.removeItem("selectedGroupId");
        }
        localStorage.setItem("smartsplitUserId", currentUserId);
        localStorage.setItem("smartsplitUserEmail", authResult.user.email);
        window.location.href = inviteCode
            ? `join-group.html?code=${encodeURIComponent(inviteCode)}`
            : "index.html";
    } catch (err) {
        message.textContent = err.message;
    } finally {
        submitBtn.disabled = false;
    }
});

// Press Enter to submit
passwordInput.addEventListener("keydown", (e) => {
    if (e.key === "Enter") submitBtn.click();
});

if (sessionStorage.getItem("openRegistration") === "1") {
    sessionStorage.removeItem("openRegistration");
    toggleLink.click();
}
