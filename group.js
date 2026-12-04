// =====================================================
// SMARTSPLIT GROUPS
// =====================================================

// =====================================================
// ELEMENTS
// =====================================================

const addGroupButton =
    document.getElementById("addGroupButton");

const groupList =
    document.getElementById("groupList");


// =====================================================
// DISPLAY GROUPS
// =====================================================

function renderSmartSplit() {

    const groups = SmartSplit.groups();

    groupList.innerHTML = "";

    // NO GROUPS
    if (groups.length === 0) {
        groupList.textContent =
            "No groups yet. Create your first group!";
        return;
    }

    // DISPLAY EACH GROUP
    groups.forEach(function (group) {

        const card = document.createElement("div");
        card.className = "group-card";

        const memberCount =
            group.memberNames?.length ||
            group.members ||
            0;

        const totalExpenses =
            Number(
                group.totalExpenses ??
                group.total_expenses
            ) || 0;

        card.innerHTML = `
            <h3></h3>
            <p class="member-count"></p>
            <p class="expense-total"></p>

            <button type="button" class="view-group-button">
                View Group
            </button>

            <button type="button" class="invite-group-button">
                Share Invite
            </button>

            <button type="button" class="delete-group-button">
                Delete
            </button>
        `;

        // Insert user-provided text safely
        card.querySelector("h3").textContent = group.name;
        card.querySelector(".member-count").textContent =
            `Members: ${memberCount}`;
        card.querySelector(".expense-total").textContent =
            `Total Expenses: ${SmartSplit.money(totalExpenses)}`;

        // VIEW GROUP
        const viewButton =
            card.querySelector(".view-group-button");

        viewButton.addEventListener("click", function () {
            SmartSplit.selectGroup(group.id);
            window.location.href = "group-details.html";
        });

        const inviteButton = card.querySelector(".invite-group-button");
        inviteButton.addEventListener("click", async function () {
            if (!group.inviteCode) {
                alert("This group does not have an invite link.");
                return;
            }
            const inviteUrl = new URL("join-group.html", window.location.href);
            inviteUrl.searchParams.set("code", group.inviteCode);
            const url = inviteUrl.toString();
            try {
                if (navigator.share) {
                    await navigator.share({ title: `${group.name} invite`, text: `Join my SplitTrack group: ${group.name}`, url });
                } else {
                    await navigator.clipboard.writeText(url);
                    alert("Invite link copied. Paste it into WhatsApp or another chat.");
                }
            } catch (error) {
                if (error.name !== "AbortError") alert("Could not share the invite link.");
            }
        });

        // DELETE GROUP
        const deleteButton =
            card.querySelector(".delete-group-button");

        if (group.role !== "owner") {
            deleteButton.hidden = true;
        }

        deleteButton.addEventListener("click", async function () {

            const confirmed = confirm(
                `Delete "${group.name}"?\n\n` +
                "This will also delete all expenses belonging to this group."
            );

            if (!confirmed) {
                return;
            }

            deleteButton.disabled = true;

            try {
                // Delete from Flask and SQLite first
                const response = await fetch(
                    `${SMARTSPLIT_API}/groups/${encodeURIComponent(group.id)}`,
                    { method: "DELETE", credentials: "include" }
                );

                if (response.status === 401) {
                    window.location.href = "login.html";
                    return;
                }

                if (!response.ok) {
                    const errorData = await response.json()
                        .catch(() => ({}));

                    throw new Error(
                        errorData.error || "Could not delete group from backend."
                    );
                }

                // Update local group data
                const updatedGroups =
                    SmartSplit.groups().filter(function (existingGroup) {
                        return String(existingGroup.id) !==
                            String(group.id);
                    });

                SmartSplit.saveGroups(updatedGroups);

                // Remove local expenses belonging to this group
                const updatedExpenses =
                    SmartSplit.expenses().filter(function (expense) {
                        return String(expense.groupId) !==
                            String(group.id);
                    });

                SmartSplit.saveExpenses(updatedExpenses);

                // Clear selected group if needed
                if (
                    String(SmartSplit.selectedGroupId()) ===
                    String(group.id)
                ) {
                    localStorage.removeItem(
                        SmartSplit.keys.selectedGroupId
                    );
                }

                renderSmartSplit();

            } catch (error) {
                console.error("Delete failed:", error);

                alert(
                    "Could not delete the group. " +
                    "Check that Flask is running and try again.\n\n" +
                    error.message
                );

                deleteButton.disabled = false;
            }
        });

        groupList.appendChild(card);
    });

} // END renderSmartSplit()


// =====================================================
// CREATE NEW GROUP
// =====================================================

addGroupButton.addEventListener("click", function () {
    window.location.href = "create-group.html";
});


// =====================================================
// LOAD GROUPS FROM FLASK BACKEND
// =====================================================

async function loadGroupsFromBackend() {
    try {
        const response = await fetch(
            SMARTSPLIT_API + "/groups",
            {
                method: "GET",
                credentials: "include"
            }
        );

        if (response.status === 401) {
            window.location.href = "login.html";
            return;
        }

        if (!response.ok) {
            throw new Error("Could not fetch groups from Flask.");
        }

        const backendGroups = await response.json();

        // Convert Flask's response into SmartSplit's frontend format.
        const groups = backendGroups.map(function (group) {
            let memberNames = [];

            if (Array.isArray(group.member_names)) {
                memberNames = group.member_names;
            } else if (Array.isArray(group.memberNames)) {
                memberNames = group.memberNames;
            }

            return {
                id: group.id,
                name: group.name,
                members: group.members,
                memberNames: memberNames,
                role: group.role,
                inviteCode: group.invite_code,
                maxMembers: group.max_members,
                totalExpenses: Number(
                    group.total_expenses ?? 0
                )
            };
        });

        // SQLite is the source of truth after a successful fetch.
        SmartSplit.saveGroups(groups);

        renderSmartSplit();

        console.log("Groups loaded successfully from Flask.");

    } catch (error) {
        console.error("Could not load groups:", error);

        // Keep the existing local data visible if Flask is unavailable.
        renderSmartSplit();
    }
}


// =====================================================
// INITIAL LOAD
// =====================================================

loadGroupsFromBackend();


// =====================================================
// UPDATE WHEN DATA CHANGES
// =====================================================

window.addEventListener(
    "smartsplit:updated",
    function () {
        renderSmartSplit();
    }
);
