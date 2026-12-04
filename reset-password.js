"use strict";

document.getElementById("resetForm").addEventListener("submit", async event => {
    event.preventDefault();
    const message = document.getElementById("message");
    const button = event.currentTarget.querySelector("button");
    button.disabled = true;
    try {
        const result = await api("/auth/reset-password", {
            method: "POST",
            body: JSON.stringify({
                token: new URLSearchParams(window.location.search).get("token"),
                password: document.getElementById("password").value
            })
        });
        message.textContent = result.message;
        document.getElementById("loginLink").hidden = false;
        event.currentTarget.hidden = true;
    } catch (error) {
        message.textContent = error.message;
        button.disabled = false;
    }
});
