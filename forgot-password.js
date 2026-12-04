"use strict";

document.getElementById("forgotForm").addEventListener("submit", async event => {
    event.preventDefault();
    const message = document.getElementById("message");
    const button = event.currentTarget.querySelector("button");
    button.disabled = true;
    message.textContent = "Sending request...";
    try {
        const result = await api("/auth/forgot-password", {
            method: "POST",
            body: JSON.stringify({ email: document.getElementById("email").value.trim() })
        });
        message.textContent = result.message;
    } catch (error) {
        message.textContent = error instanceof TypeError
            ? "Cannot reach Flask at 127.0.0.1:5000. Start the backend, then try again."
            : error.message;
    } finally {
        button.disabled = false;
    }
});
