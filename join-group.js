"use strict";

const code = new URLSearchParams(window.location.search).get("code");
const groupName = document.getElementById("groupName");
const groupInfo = document.getElementById("groupInfo");
const message = document.getElementById("inviteMessage");
const joinButton = document.getElementById("joinButton");
const loginLink = document.getElementById("loginLink");
const registerLink = document.getElementById("registerLink");

async function loadInvite() {
    if (!code) throw new Error("This invite link has no code.");
    const invite = await api(`/groups/invite/${encodeURIComponent(code)}`);
    groupName.textContent = invite.name;
    groupInfo.textContent = `${invite.members} of ${invite.max_members} members have joined.`;
    if (!invite.available) {
        message.textContent = "This group is full.";
        return;
    }
    try {
        await api("/auth/me");
        joinButton.hidden = false;
    } catch (_) {
        message.textContent = "Log in or create an account to join this group.";
        loginLink.href = `login.html?invite=${encodeURIComponent(code)}`;
        registerLink.href = `login.html?invite=${encodeURIComponent(code)}`;
        loginLink.hidden = false;
        registerLink.hidden = false;
        registerLink.addEventListener("click", () => sessionStorage.setItem("openRegistration", "1"));
    }
}

joinButton.addEventListener("click", async () => {
    joinButton.disabled = true;
    try {
        const result = await api(`/groups/invite/${encodeURIComponent(code)}/join`, { method: "POST" });
        const backendGroups = await api("/groups");
        SmartSplit.saveGroups(backendGroups.map(group => ({
            id: group.id,
            name: group.name,
            members: group.members,
            memberNames: group.member_names || [],
            memberDisplayNames: group.member_display_names || [],
            role: group.role,
            inviteCode: group.invite_code,
            maxMembers: group.max_members,
            totalExpenses: Number(group.total_expenses || 0)
        })));
        localStorage.setItem("selectedGroupId", String(result.groupId));
        window.location.href = "group-details.html";
    } catch (error) {
        message.textContent = error.message;
        joinButton.disabled = false;
    }
});

loadInvite().catch(error => {
    groupName.textContent = "Invite unavailable";
    message.textContent = error.message;
});
