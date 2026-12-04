"use strict";

const API_BASE = SMARTSPLIT_API;
const LOGIN_PAGE = "login.html";
const createGroupForm = document.getElementById("createGroupForm");
const membersInput = document.getElementById("members");
const inviteResult = document.getElementById("inviteResult");
const inviteLinkInput = document.getElementById("inviteLink");
const savedGroupList = document.getElementById("savedGroupList");

function makeInviteLink(code) {
    const url = new URL("join-group.html", window.location.href);
    url.searchParams.set("code", code);
    return url.toString();
}

function renderSavedGroups(groups) {
    savedGroupList.replaceChildren();
    if (!groups.length) {
        savedGroupList.textContent = "No groups yet. Create your first group below.";
        return;
    }

    groups.forEach(group => {
        const card = document.createElement("article");
        card.className = "group-card";

        const heading = document.createElement("h3");
        heading.textContent = group.name;
        const count = document.createElement("p");
        count.textContent = `Members: ${group.members} / ${group.max_members}`;
        const role = document.createElement("p");
        role.textContent = group.role === "owner" ? "You created this group" : "You are a member";
        card.append(heading, count, role);

        if (group.invite_code) {
            const code = document.createElement("p");
            code.textContent = `Invite code: ${group.invite_code}`;
            const link = makeInviteLink(group.invite_code);
            const share = document.createElement("button");
            share.type = "button";
            share.textContent = "Share Invite";
            share.addEventListener("click", async () => {
                try {
                    if (navigator.share) {
                        await navigator.share({ title: `${group.name} invite`, text: `Join my SplitTrack group: ${group.name}`, url: link });
                    } else {
                        await navigator.clipboard.writeText(link);
                        alert("Invite link copied. Paste it into WhatsApp or another chat.");
                    }
                } catch (error) {
                    if (error.name !== "AbortError") alert("Could not share the invite link.");
                }
            });
            card.append(code, share);
        }

        const open = document.createElement("a");
        open.href = "group.html";
        open.textContent = "Open groups";
        card.appendChild(open);
        savedGroupList.appendChild(card);
    });
}

async function loadSavedGroups() {
    savedGroupList.textContent = "Loading your groups...";
    try {
        const groups = await api("/groups");
        SmartSplit.saveGroups(groups.map(group => ({
            id: group.id,
            name: group.name,
            members: group.members,
            maxMembers: group.max_members,
            memberNames: group.member_names || [],
            inviteCode: group.invite_code,
            role: group.role,
            totalExpenses: Number(group.total_expenses || 0)
        })));
        renderSavedGroups(groups);
    } catch (error) {
        savedGroupList.textContent = error.message || "Could not load your groups from the database.";
    }
}

createGroupForm.addEventListener("submit", async event => {
    event.preventDefault();
    const name = document.getElementById("groupName").value.trim();
    const maxMembers = parseInt(membersInput.value, 10);
    if (!name || !Number.isInteger(maxMembers) || maxMembers < 2 || maxMembers > 100) {
        alert("Enter a group name and a group size between 2 and 100.");
        return;
    }

    const submitButton = createGroupForm.querySelector('[type="submit"]');
    submitButton.disabled = true;
    try {
        const response = await fetch(`${API_BASE}/groups`, {
            method: "POST",
            credentials: "include",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ name, maxMembers })
        });
        if (response.status === 401) {
            window.location.href = LOGIN_PAGE;
            return;
        }
        const data = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(data.error || "Could not save the group.");

        document.getElementById("inviteCode").textContent = data.invite_code;
        inviteLinkInput.value = makeInviteLink(data.invite_code);
        inviteResult.hidden = false;
        await loadSavedGroups();
        document.getElementById("groupName").value = "";
        membersInput.value = "4";
        savedGroupList.scrollIntoView({ behavior: "smooth", block: "start" });
    } catch (error) {
        alert(`Could not save the group to the database.\n\n${error.message}`);
    } finally {
        submitButton.disabled = false;
    }
});

document.getElementById("copyInvite").addEventListener("click", async () => {
    try {
        await navigator.clipboard.writeText(inviteLinkInput.value);
        alert("Invite link copied.");
    } catch (_) {
        inviteLinkInput.select();
        alert("Copy the selected invite link.");
    }
});

document.getElementById("shareInvite").addEventListener("click", async () => {
    try {
        if (navigator.share) {
            await navigator.share({ title: "SplitTrack group invite", url: inviteLinkInput.value });
        } else {
            await navigator.clipboard.writeText(inviteLinkInput.value);
            alert("Invite link copied. Paste it into WhatsApp or another chat.");
        }
    } catch (error) {
        if (error.name !== "AbortError") alert("Could not share the invite link.");
    }
});

loadSavedGroups();
