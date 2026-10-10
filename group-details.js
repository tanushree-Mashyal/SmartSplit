
/* =================================================
   SmartSplit - Group Details
================================================= */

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


// =================================================
// GET CURRENT USER
// =================================================

function getYourName() {
    const profile = SmartSplit.profile();
    return (profile.name || "Tanushree").trim();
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
        frame.style.cssText =
            "width:95%;height:90vh;border:none;";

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
            "http://127.0.0.1:5000/api/expenses"
        );

        if (!response.ok) {
            throw new Error("Failed to load expenses.");
        }

        const backendExpenses = await response.json();
        const localExpenses = SmartSplit.expenses();

        // Keep local expenses that do not have a matching
        // backend record. Backend IDs are used for matching.
        const localOnlyExpenses = localExpenses.filter(
            function(localExpense) {
                return !backendExpenses.some(
                    function(backendExpense) {
                        return (
                            String(backendExpense.id) ===
                                String(localExpense.id) &&
                            String(backendExpense.groupId) ===
                                String(localExpense.groupId)
                        );
                    }
                );
            }
        );

        const mergedExpenses = [
            ...localOnlyExpenses,
            ...backendExpenses
        ];

        SmartSplit.saveExpenses(mergedExpenses);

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

        // Continue displaying local data if Flask is unavailable.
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

    const members = group.memberNames || [];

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
                            `http://127.0.0.1:5000/api/expenses/${expense.id}`,
                            {
                                method: "DELETE"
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

                        // Reload the backend data and redraw.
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
            if (
                person.toLowerCase() === paidBy.toLowerCase()
            ) {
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

loadExpensesFromBackend();
