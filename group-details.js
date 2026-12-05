
// =================================================
// SmartSplit - Group Details
// =================================================


// =================================================
// ELEMENTS
// =================================================

const groupName = document.getElementById("groupName");
const groupMemberCount = document.getElementById("groupMemberCount");
const memberList = document.getElementById("memberList");
const paidList = document.getElementById("paidList");
const oweList = document.getElementById("oweList");
const settlementStatus = document.getElementById("settlementStatus");
const settleButton = document.getElementById("settleButton");
const addExpenseButton = document.getElementById("addExpenseButton");

async function loadGroupMembers() {
    const group = SmartSplit.selectedGroup();
    if (!group) return;
    try {
        const members = await api(`/groups/${encodeURIComponent(group.id)}/members`);
        memberList.replaceChildren();
        groupMemberCount.textContent = `${members.length} member${members.length === 1 ? "" : "s"}`;
        members.forEach(member => {
            const item = document.createElement("li");
            const name = document.createElement("span");
            name.textContent = `${member.name}${member.role === "owner" ? " (owner)" : ""}`;
            item.appendChild(name);
            if (group.role === "owner" && member.role !== "owner") {
                const removeButton = document.createElement("button");
                removeButton.type = "button";
                removeButton.textContent = "Remove";
                removeButton.addEventListener("click", async () => {
                    if (!confirm(`Remove ${member.name} from ${group.name}?`)) return;
                    removeButton.disabled = true;
                    try {
                        await api(`/groups/${encodeURIComponent(group.id)}/members/${encodeURIComponent(member.id)}`, {
                            method: "DELETE",
                        });
                        const groups = await api("/groups");
                        SmartSplit.saveGroups(groups.map(item => ({
                            id: item.id, name: item.name, members: item.members,
                            memberNames: item.member_names || [], role: item.role,
                            memberDisplayNames: item.member_display_names || [],
                            inviteCode: item.invite_code,
                            maxMembers: item.max_members,
                            totalExpenses: Number(item.total_expenses || 0),
                        })));
                        renderSmartSplit();
                        await loadGroupMembers();
                    } catch (error) {
                        alert(error.message || "Could not remove this member.");
                        removeButton.disabled = false;
                    }
                });
                item.append(" ", removeButton);
            }
            memberList.appendChild(item);
        });
    } catch (error) {
        console.error("Could not load group members:", error);
        const notice = document.createElement("li");
        notice.textContent = "Could not load profile names. Restart the backend, then refresh this page.";
        memberList.appendChild(notice);
    }
}


// =================================================
// GET CURRENT USER
// =================================================

function getYourName() {
    const accountEmail = localStorage.getItem("smartsplitUserEmail");
    if (accountEmail) return accountEmail.trim();
    const profile = SmartSplit.profile();
    return (profile.name || "").trim();
}


// =================================================
// VIEW RECEIPT
// =================================================

function openReceipt(receipt) {
    if (!receipt || !receipt.data) {
        alert("Receipt is not available.");
        return;
    }

    const newWindow = window.open("", "_blank");

    if (!newWindow) {
        alert("Please allow pop-ups to view the receipt.");
        return;
    }

    const title = receipt.name || "Receipt";

    newWindow.document.title = title;

    const heading = newWindow.document.createElement("h2");
    heading.textContent = title;

    const body = newWindow.document.body;

    body.innerHTML = "";
    body.style.cssText =
        "margin:0;padding:20px;background:#0f172a;" +
        "color:white;font-family:Arial,sans-serif;text-align:center;";

    body.appendChild(heading);

    if (receipt.type === "application/pdf") {
        const frame = newWindow.document.createElement("iframe");

        frame.src = receipt.data;
        frame.title = "Receipt PDF";
        frame.style.cssText = "width:95%;height:90vh;border:none;";

        body.appendChild(frame);
    } else {
        const image = newWindow.document.createElement("img");

        image.src = receipt.data;
        image.alt = "Receipt";
        image.style.cssText =
            "max-width:95%;max-height:90vh;border-radius:10px;";

        body.appendChild(image);
    }
}


// =================================================
// LOAD EXPENSES FROM FLASK BACKEND
// =================================================

async function loadExpensesFromBackend() {

    try {
        const response = await fetch(
            SMARTSPLIT_API + "/expenses",
            { credentials: "include" }
        );

        if (!response.ok) {
            throw new Error(
                "Failed to load expenses from backend."
            );
        }

        const backendExpenses = await response.json();

        // Backend is the source of truth for expenses.
        SmartSplit.saveExpenses(backendExpenses);

        // Recalculate the selected group's total.
        const group = SmartSplit.selectedGroup();

        if (group) {
            SmartSplit.refreshGroupTotal(group.id);
        }

        // Refresh the Group Details page.
        renderSmartSplit();

        console.log(
            "Expenses loaded from backend:",
            backendExpenses
        );

    } catch (error) {

        console.error(
            "Failed to load backend expenses:",
            error
        );

        // Keep the page usable if Flask is unavailable.
        renderSmartSplit();
    }
}



// =================================================
// RENDER PAGE
// =================================================

function renderSmartSplit() {
    const group = SmartSplit.selectedGroup();

    // ---------------------------------------------
    // NO GROUP SELECTED
    // ---------------------------------------------

    if (!group) {
        groupName.textContent = "No group selected";
        groupMemberCount.textContent = "";
        memberList.innerHTML = "<li>No group selected.</li>";
        paidList.innerHTML = "<p>No expenses yet.</p>";
        oweList.innerHTML = "<p>No outstanding balances.</p>";

        settlementStatus.textContent = "Nothing to settle yet.";
        settleButton.disabled = true;

        return;
    }

    settleButton.disabled = false;

    // ---------------------------------------------
    // GROUP INFORMATION
    // ---------------------------------------------

    groupName.textContent = group.name || "Unnamed Group";

    const members = group.memberDisplayNames?.length
        ? group.memberDisplayNames
        : (group.memberNames || []);

    groupMemberCount.textContent =
        `${members.length} member${members.length === 1 ? "" : "s"}`;

    // ---------------------------------------------
    // MEMBER LIST
    // ---------------------------------------------

    memberList.innerHTML = "";

    if (members.length === 0) {
        memberList.innerHTML = "<li>No members added yet.</li>";
    } else {
        members.forEach(function(member) {
            const li = document.createElement("li");

            li.textContent = member;
            memberList.appendChild(li);
        });
    }

    // ---------------------------------------------
    // GROUP EXPENSES
    // ---------------------------------------------

    const expenses = SmartSplit.getGroupExpenses(group.id);

    console.log("Selected group:", group);
    console.log("Group expenses:", expenses);

    // ---------------------------------------------
    // PAID LIST
    // ---------------------------------------------

    paidList.innerHTML = "";

    if (expenses.length === 0) {
        paidList.innerHTML = "<p>No expenses yet.</p>";
    } else {
        expenses.forEach(function(expense) {
            const wrapper = document.createElement("div");

            wrapper.style.position = "relative";

            // EXPENSE INFORMATION

            const p = document.createElement("p");

            p.textContent =
                `${expense.expenseName || "Expense"}: ` +
                `${expense.paidBy || "Unknown"} paid ` +
                `${SmartSplit.money(expense.amount)}`;

            wrapper.appendChild(p);

            // EDIT EXPENSE

            const editButton = document.createElement("button");

            editButton.type = "button";
            editButton.textContent = "Edit";

            editButton.addEventListener("click", function() {
                localStorage.setItem(
                    "editingExpenseId",
                    String(expense.id)
                );

                SmartSplit.selectGroup(group.id);

                window.location.href = "add-expense.html";
            });

            wrapper.appendChild(editButton);

            // DELETE EXPENSE

            const deleteButton = document.createElement("button");

            deleteButton.type = "button";
            deleteButton.textContent = "Delete";

            deleteButton.addEventListener(
                "click",
                async function() {
                    const confirmed = confirm(
                        `Delete "${expense.expenseName || "this expense"}"?\n\n` +
                        "This expense will be permanently removed."
                    );

                    if (!confirmed) {
                        return;
                    }

                    try {
                        // Delete from the backend first.

                        const response = await fetch(
                            `${SMARTSPLIT_API}/expenses/${expense.id}`,
                            {
                                method: "DELETE",
                                credentials: "include"
                            }
                        );

                        const result = await response.json();

                        if (!response.ok) {
                            throw new Error(
                                result.error ||
                                "Failed to delete expense."
                            );
                        }

                        // Remove the deleted expense locally.

                        const updatedExpenses =
                            SmartSplit.expenses().filter(
                                function(existingExpense) {
                                    return (
                                        String(existingExpense.id) !==
                                        String(expense.id)
                                    );
                                }
                            );

                        SmartSplit.saveExpenses(updatedExpenses);

                        // Update the group's local total.

                        SmartSplit.refreshGroupTotal(group.id);

                        // Reload backend data and redraw.

                        await loadExpensesFromBackend();

                        alert("Expense deleted successfully!");

                    } catch (error) {
                        console.error(
                            "Expense deletion failed:",
                            error
                        );

                        alert(
                            "Could not delete the expense.\n" +
                            error.message
                        );
                    }
                }
            );

            wrapper.appendChild(deleteButton);

            // VIEW RECEIPT

            if (expense.receipt && expense.receipt.data) {
                const receiptButton =
                    document.createElement("button");

                receiptButton.type = "button";
                receiptButton.textContent = "View Receipt";

                receiptButton.addEventListener("click", function() {
                    openReceipt(expense.receipt);
                });

                wrapper.appendChild(receiptButton);
            }

            paidList.appendChild(wrapper);
        });
    }

    // ---------------------------------------------
    // WHO OWES WHOM
    // ---------------------------------------------

    oweList.innerHTML = "";

    const yourName = getYourName().toLowerCase();
    let outstanding = false;

    expenses.forEach(function(expense) {
        const people = expense.people || [];
        const shares = expense.shares || {};
        const paidBy = expense.paidBy;

        if (!paidBy || people.length === 0) {
            return;
        }

        people.forEach(function(person) {
            // The payer does not owe themselves.

            if (person.toLowerCase() === paidBy.toLowerCase()) {
                return;
            }

            const share = Number(shares[person] || 0);

            if (share <= 0.005) {
                return;
            }

            outstanding = true;

            const p = document.createElement("p");

            // You owe the payer.

            if (person.toLowerCase() === yourName) {
                p.textContent =
                    `You owe ${paidBy} ${SmartSplit.money(share)}`;
            }

            // Someone else owes you.

            else if (paidBy.toLowerCase() === yourName) {
                p.textContent =
                    `${person} owes you ${SmartSplit.money(share)}`;
            }

            // Neither person is you.

            else {
                p.textContent =
                    `${person} owes ${paidBy} ${SmartSplit.money(share)}`;
            }

            oweList.appendChild(p);
        });
    });

    // ---------------------------------------------
    // OUTSTANDING BALANCE MESSAGE
    // ---------------------------------------------

    if (!outstanding) {
        oweList.innerHTML = "<p>No outstanding balances.</p>";
    }

    // ---------------------------------------------
    // SETTLEMENT STATUS
    // ---------------------------------------------

    if (expenses.length === 0) {
        settlementStatus.textContent = "Nothing to settle yet.";
    } else if (!outstanding) {
        settlementStatus.textContent = "All expenses are settled.";
    } else {
        settlementStatus.textContent =
            "There are outstanding balances.";
    }
}


// =================================================
// ADD EXPENSE BUTTON
// =================================================

addExpenseButton.addEventListener("click", function() {
    localStorage.removeItem("editingExpenseId");
    window.location.href = "add-expense.html";
});


// =================================================
// SETTLE UP BUTTON
// =================================================

settleButton.addEventListener("click", function() {
    const group = SmartSplit.selectedGroup();

    if (!group) {
        alert("Please select a group first.");
        return;
    }

    const expenses = SmartSplit.getGroupExpenses(group.id);

    if (expenses.length === 0) {
        alert("There are no expenses to settle.");
        return;
    }

    window.location.href = "settlements.html";
});


// =================================================
// REFRESH WHEN DATA CHANGES
// =================================================

window.addEventListener("smartsplit:updated", function() {
    renderSmartSplit();
});


// =================================================
// INITIAL LOAD
// =================================================

loadExpensesFromBackend().then(loadGroupMembers);
