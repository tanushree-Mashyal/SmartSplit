
const API_URL = SMARTSPLIT_API + "/profile";

// ===============================
// ELEMENTS
// ===============================

const nameInput = document.getElementById("name");
const upiInput = document.getElementById("upi");
const currencyInput = document.getElementById("currency");
const reminderInput = document.getElementById("payment-reminder");

const saveButton = document.getElementById("save-profile-button");
const logoutButton = document.getElementById("logout-button");

const photoInput = document.getElementById("profile-picture");
const photoPreview = document.getElementById("profile-photo-preview");
const removePhotoButton = document.getElementById("remove-photo-button");

const displayName = document.getElementById("profile-display-name");
const profileStatus = document.getElementById("profile-status");

const qrElement = document.getElementById("upi-qr");
const qrStatus = document.getElementById("qr-status");
const downloadQrButton = document.getElementById("download-qr-button");

const reminderStatus = document.getElementById("reminder-status");
const groupInviteInput = document.getElementById("group-invite-input");
const joinGroupButton = document.getElementById("join-group-button");
const joinGroupStatus = document.getElementById("join-group-status");

function extractInviteCode(value) {
    const text = value.trim();
    if (!text) return "";
    if (!text.includes("/") && !text.includes("?") && !text.includes(":")) {
        return text.toUpperCase();
    }
    try {
        const url = new URL(text);
        const code = url.searchParams.get("code");
        if (code) return code.toUpperCase();
        const match = url.pathname.match(/\/invite\/([A-Z0-9]+)\/?$/i);
        return match ? match[1].toUpperCase() : "";
    } catch (_) {
        return "";
    }
}

if (joinGroupButton) {
    joinGroupButton.addEventListener("click", async function () {
        const code = extractInviteCode(groupInviteInput.value);
        if (!code) {
            joinGroupStatus.textContent = "Paste a valid group invite link or code.";
            return;
        }
        joinGroupButton.disabled = true;
        joinGroupStatus.textContent = "Joining group...";
        try {
            const invite = await api(`/groups/invite/${encodeURIComponent(code)}`);
            if (!invite.available) throw new Error("This group is full.");
            const result = await api(`/groups/invite/${encodeURIComponent(code)}/join`, {
                method: "POST"
            });
            const groups = await api("/groups");
            SmartSplit.saveGroups(groups.map(group => ({
                id: group.id,
                name: group.name,
                members: group.members,
                maxMembers: group.max_members,
                memberNames: group.member_names || [],
                memberDisplayNames: group.member_display_names || [],
                role: group.role,
                inviteCode: group.invite_code,
                totalExpenses: Number(group.total_expenses || 0)
            })));
            SmartSplit.selectGroup(result.groupId);
            joinGroupStatus.textContent = `You joined ${invite.name}.`;
            groupInviteInput.value = "";
            const open = document.createElement("a");
            open.href = "group-details.html";
            open.textContent = " Open group";
            joinGroupStatus.appendChild(open);
        } catch (error) {
            joinGroupStatus.textContent = error.message;
        } finally {
            joinGroupButton.disabled = false;
        }
    });
}

// ===============================
// PROFILE PHOTO STATE
// ===============================

// The photo stays here until Save Changes is clicked.
let currentPhoto = null;
let isLoading = false;


// ===============================
// STATUS MESSAGE
// ===============================

function showStatus(message, isError = false) {
    if (!profileStatus) return;

    profileStatus.textContent = message;
    profileStatus.style.color = isError ? "#ff7777" : "#70e1a1";
}


// ===============================
// UPDATE PROFILE DISPLAY
// ===============================

function updateProfileDisplay() {
    const name = nameInput.value.trim();

    if (displayName) {
        displayName.textContent = name || "Your Profile";
    }

    if (photoPreview) {
        if (currentPhoto) {
            photoPreview.src = currentPhoto;
            photoPreview.style.display = "block";
        } else {
            photoPreview.removeAttribute("src");
            photoPreview.style.display = "none";
        }
    }

    if (reminderStatus) {
        reminderStatus.textContent = reminderInput.checked
            ? "Payment reminders enabled"
            : "Payment reminders disabled";
    }
}


// ===============================
// GENERATE UPI QR CODE
// ===============================

function generateQRCode() {
    if (!qrElement) return;

    qrElement.innerHTML = "";

    const upi = upiInput.value.trim();
    const name = nameInput.value.trim();

    // Basic UPI ID format check.
    const validUpi = /^[\w.-]+@[\w.-]+$/.test(upi);

    if (!upi || !validUpi) {
        if (qrStatus) {
            qrStatus.textContent = "Enter a valid UPI ID to generate your QR code.";
        }

        if (downloadQrButton) {
            downloadQrButton.disabled = true;
        }

        return;
    }

    // Check whether the QRCode library is loaded.
    if (typeof QRCode === "undefined") {
        if (qrStatus) {
            qrStatus.textContent =
                "QR code library is unavailable. Check your HTML script.";
        }

        if (downloadQrButton) {
            downloadQrButton.disabled = true;
        }

        return;
    }

    const paymentLink =
        "upi://pay?pa=" + encodeURIComponent(upi) +
        "&pn=" + encodeURIComponent(name || "SmartSplit User");

    try {
        new QRCode(qrElement, {
            text: paymentLink,
            width: 220,
            height: 220,
            correctLevel: QRCode.CorrectLevel.M
        });

        if (qrStatus) {
            qrStatus.textContent =
                "QR code generated for " + upi +
                ". Verify the recipient before making a payment.";
        }

        if (downloadQrButton) {
            downloadQrButton.disabled = false;
        }
    } catch (error) {
        console.error("QR generation failed:", error);

        if (qrStatus) {
            qrStatus.textContent = "Could not generate the QR code.";
        }

        if (downloadQrButton) {
            downloadQrButton.disabled = true;
        }
    }
}


// ===============================
// LOAD PROFILE FROM FLASK
// ===============================

async function loadProfile() {
    isLoading = true;
    saveButton.disabled = true;
    showStatus("Loading profile...");

    try {
        const response = await fetch(API_URL, { credentials: "include" });

        if (!response.ok) {
            throw new Error("Server returned status " + response.status);
        }

        const profile = await response.json();

        SmartSplit.saveProfile({
            name: profile.name || "",
            upi: profile.upi || "",
            currency: profile.currency || "inr",
            reminder: Boolean(profile.reminder),
            photo: profile.photo || null
        });

        nameInput.value = profile.name || "";
        upiInput.value = profile.upi || "";
        currencyInput.value = profile.currency || "inr";
        reminderInput.checked = Boolean(profile.reminder);

        currentPhoto = profile.photo || null;

        updateProfileDisplay();
        generateQRCode();

        showStatus("Profile loaded from the database.");
    } catch (error) {
        console.error("Could not load profile:", error);

        showStatus(
            "Could not load your profile. Check that Flask is running.",
            true
        );
    } finally {
        isLoading = false;
        saveButton.disabled = false;
    }
}


// ===============================
// SAVE PROFILE TO FLASK + SQLITE
// ===============================

async function saveProfile() {
    if (isLoading) return;

    const profile = {
        name: nameInput.value.trim(),
        upi: upiInput.value.trim(),
        currency: currencyInput.value,
        reminder: reminderInput.checked,
        photo: currentPhoto
    };

    // Basic frontend validation.
    if (profile.name.length > 80) {
        showStatus("Name must be 80 characters or fewer.", true);
        return;
    }

    if (
        profile.upi &&
        !/^[\w.-]+@[\w.-]+$/.test(profile.upi)
    ) {
        showStatus("Please enter a valid UPI ID.", true);
        return;
    }

    saveButton.disabled = true;
    showStatus("Saving profile to the database...");

    try {
        const response = await fetch(API_URL, {
            method: "POST",
            credentials: "include",
            headers: {
                "Content-Type": "application/json"
            },
            body: JSON.stringify(profile)
        });

        const result = await response.json();

        if (!response.ok) {
            throw new Error(result.error || "Could not save profile.");
        }

        // Use the saved values returned by Flask.
        currentPhoto = result.photo || null;
        SmartSplit.saveProfile({
            name: result.name || "",
            upi: result.upi || "",
            currency: result.currency || "inr",
            reminder: Boolean(result.reminder),
            photo: result.photo || null
        });

        updateProfileDisplay();
        generateQRCode();

        showStatus("Profile saved successfully to SQLite.");
    } catch (error) {
        console.error("Could not save profile:", error);

        showStatus(
            error.message || "Could not save profile. Check the backend.",
            true
        );
    } finally {
        saveButton.disabled = false;
    }
}


// ===============================
// SELECT PROFILE PICTURE
// ===============================

if (photoInput) {
    photoInput.addEventListener("change", function () {
        const file = photoInput.files[0];

        if (!file) return;

        if (!file.type.startsWith("image/")) {
            showStatus("Please select an image file.", true);
            photoInput.value = "";
            return;
        }

        // Limit the original image to 1 MB.
        if (file.size > 1024 * 1024) {
            showStatus("Please select an image smaller than 1 MB.", true);
            photoInput.value = "";
            return;
        }

        const reader = new FileReader();

        reader.onload = function () {
            currentPhoto = reader.result;

            updateProfileDisplay();

            showStatus(
                "Photo selected. Click Save Changes to store it in SQLite."
            );
        };

        reader.onerror = function () {
            showStatus("Could not read the selected image.", true);
        };

        reader.readAsDataURL(file);
    });
}


// ===============================
// REMOVE PROFILE PICTURE
// ===============================

if (removePhotoButton) {
    removePhotoButton.addEventListener("click", function () {
        currentPhoto = null;

        if (photoInput) {
            photoInput.value = "";
        }

        updateProfileDisplay();

        showStatus(
            "Photo removed from the form. Click Save Changes to confirm."
        );
    });
}


// ===============================
// SAVE BUTTON
// ===============================

saveButton.addEventListener("click", saveProfile);


// ===============================
// LIVE PROFILE PREVIEW
// ===============================

nameInput.addEventListener("input", function () {
    updateProfileDisplay();
});

upiInput.addEventListener("input", function () {
    generateQRCode();
});

reminderInput.addEventListener("change", function () {
    updateProfileDisplay();
});


// ===============================
// DOWNLOAD QR CODE
// ===============================

if (downloadQrButton) {
    downloadQrButton.addEventListener("click", function () {
        if (!qrElement) return;

        const canvas = qrElement.querySelector("canvas");
        const image = qrElement.querySelector("img");

        let imageUrl = null;

        if (canvas) {
            imageUrl = canvas.toDataURL("image/png");
        } else if (image && image.src) {
            imageUrl = image.src;
        }

        if (!imageUrl) {
            showStatus("Generate a QR code before downloading.", true);
            return;
        }

        const link = document.createElement("a");
        link.href = imageUrl;
        link.download = "smartsplit-upi-qr.png";
        link.click();
    });
}


// ===============================
// LOGOUT
// ===============================

if (logoutButton) {
    logoutButton.addEventListener("click", function () {
        const confirmed = confirm("Are you sure you want to logout?");

        if (!confirmed) return;

        alert("Logout will be connected to the login system later.");
    });
}


// ===============================
// INITIAL LOAD
// ===============================

loadProfile();
