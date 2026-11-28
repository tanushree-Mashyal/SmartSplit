let mode = "login";   // "login" or "register"

const emailInput = document.getElementById("email");
const passwordInput = document.getElementById("password");
const submitBtn = document.getElementById("submitBtn");
const message = document.getElementById("message");
const formTitle = document.getElementById("formTitle");
const toggleText = document.getElementById("toggleText");
const toggleLink = document.getElementById("toggleLink");

// If already logged in, skip this page
api("/auth/me").then(() => { window.location.href = "index.html"; }).catch(() => {});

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
        await api(path, {
            method: "POST",
            body: JSON.stringify({ email, password }),
        });
        window.location.href = "index.html";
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