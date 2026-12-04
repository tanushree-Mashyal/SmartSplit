"use strict";

// =====================================================
// SMARTSPLIT - ADD / EDIT EXPENSE
// Backend: Flask + SQLite
// =====================================================

const API_BASE = SMARTSPLIT_API;
const LOGIN_PAGE = "login.html"; // change to your actual login page

const form = document.getElementById("expense-form");
const groupSelect = document.getElementById("group-select");
const paidBySelect = document.getElementById("paid-by");
const peopleContainer = document.getElementById("people-container");
const submitExpenseButton = document.getElementById("submitExpenseButton");
const pageSubtitle = document.getElementById("pageSubtitle");

const amountInput = document.getElementById("amount");
const expenseNameInput = document.getElementById("expense-name");
const dateInput = document.getElementById("date");
const categoryInput = document.getElementById("category");
const notesInput = document.getElementById("notes");
const receiptInput = document.getElementById("receipt");
const unequalInputs = document.getElementById("unequal-inputs");
const splitResult = document.getElementById("split-result");

const editingExpenseId = localStorage.getItem("editingExpenseId");

let editingExpense = null;
let savingExpense = false;


// =====================================================
// API HELPER
// Sends the session cookie and handles 401 (not logged in)
// =====================================================

async function apiRequest(path, options = {}) {
    const response = await fetch(`${API_BASE}${path}`, {
        ...options,
        credentials: "include", // REQUIRED so the session cookie is sent
        headers: {
            ...(options.body ? { "Content-Type": "application/json" } : {}),
            ...(options.headers || {})
        }
    });

    if (response.status === 401) {
        const authError = new Error("Login required");
        authError.isAuthError = true;
        window.location.href = LOGIN_PAGE;
        throw authError;
    }

    const data = await response.json().catch(() => ({}));

    if (!response.ok) {
        throw new Error(
            data.error || `Request failed (${response.status}).`
        );
    }

    return data;
}


// =====================================================
// NORMALIZE BACKEND DATA
// =====================================================

function normalizeGroup(group) {
    let memberNames = group.member_names ?? group.memberNames ?? [];

    if (!Array.isArray(memberNames)) {
        memberNames = [];
    }

    return {
        id: group.id,
        name: group.name,
        members: Number(group.members) || memberNames.length,
        memberNames: memberNames,
        totalExpenses: Number(
            group.total_expenses ?? group.totalExpenses ?? 0
        )
    };
}


function normalizeExpense(expense) {
    return {
        id: expense.id,
        groupId: expense.groupId ?? expense.group_id,
        expenseName: expense.expenseName ?? expense.expense_name,
        amount: Number(expense.amount) || 0,
        paidBy: expense.paidBy ?? expense.paid_by,
        date: expense.date,
        category: expense.category || "",
        people: Array.isArray(expense.people) ? expense.people : [],
        splitMethod: expense.splitMethod ?? expense.split_method,
        shares: expense.shares || {},
        notes: expense.notes || "",
        receipt: expense.receipt ?? null
    };
}


// =====================================================
// LOAD DATA FROM FLASK
// =====================================================

async function loadBackendData() {
    const [backendGroups, backendExpenses] = await Promise.all([
        apiRequest("/groups"),
        apiRequest("/expenses")
    ]);

    if (!Array.isArray(backendGroups) || !Array.isArray(backendExpenses)) {
        throw new Error("The backend returned an invalid data format.");
    }

    const groups = backendGroups.map(normalizeGroup);
    const expenses = backendExpenses.map(normalizeExpense);

    // Keep the existing SmartSplit data layer in sync.
    SmartSplit.saveGroups(groups);
    SmartSplit.saveExpenses(expenses);

    return { groups, expenses };
}


// =====================================================
// POPULATE GROUP DROPDOWN
// =====================================================

function populateGroups(groups) {
    groupSelect.innerHTML = "";

    const placeholder = document.createElement("option");
    placeholder.value = "";
    placeholder.textContent = "Select group";
    groupSelect.appendChild(placeholder);

    groups.forEach(function (group) {
        const option = document.createElement("option");

        option.value = String(group.id);
        option.textContent = group.name;

        groupSelect.appendChild(option);
    });
}


// =====================================================
// LOAD MEMBERS FOR THE SELECTED GROUP
// =====================================================

function loadGroupMembers() {
    const groupId = groupSelect.value;

    paidBySelect.innerHTML =
        '<option value="">Select person</option>';

    peopleContainer.innerHTML = "";
    unequalInputs.innerHTML = "";
    splitResult.textContent = "";

    if (!groupId) {
        peopleContainer.textContent = "Select a group first.";
        return;
    }

    const group = SmartSplit.groups().find(function (item) {
        return String(item.id) === String(groupId);
    });

    if (!group) {
        peopleContainer.textContent = "Group not found.";
        return;
    }

    const members = group.memberNames || [];

    if (members.length === 0) {
        peopleContainer.textContent =
            "This group has no member names saved. Check the group data in SQLite.";
        return;
    }

    members.forEach(function (member, index) {
        const paidOption = document.createElement("option");
        paidOption.value = member;
        paidOption.textContent = member;
        paidBySelect.appendChild(paidOption);

        const wrapper = document.createElement("div");
        const checkbox = document.createElement("input");
        const label = document.createElement("label");

        checkbox.type = "checkbox";
        checkbox.id = `person-${index}`;
        checkbox.name = "people";
        checkbox.value = member;

        label.htmlFor = checkbox.id;
        label.textContent = member;

        checkbox.addEventListener("change", function () {
            if (document.getElementById("equal").checked) {
                calculateEqualSplit();
            }

            if (document.getElementById("unequal").checked) {
                createUnequalInputs();
            }
        });

        wrapper.appendChild(checkbox);
        wrapper.appendChild(label);
        peopleContainer.appendChild(wrapper);
    });
}


// =====================================================
// SELECTED PEOPLE
// =====================================================

function getPeople() {
    return Array.from(
        document.querySelectorAll('input[name="people"]:checked')
    ).map(function (input) {
        return input.value;
    });
}


// =====================================================
// EQUAL SPLIT
// =====================================================

function calculateEqualSplit() {
    const amount = Number(amountInput.value);
    const people = getPeople();

    if (amount > 0 && people.length > 0) {
        const share = amount / people.length;

        splitResult.textContent =
            `Each person pays: ${SmartSplit.money(share)}`;
    } else {
        splitResult.textContent =
            "Select people and enter an amount.";
    }
}


// =====================================================
// UNEQUAL SPLIT INPUTS
// =====================================================

function createUnequalInputs() {
    unequalInputs.innerHTML = "";

    const people = getPeople();

    people.forEach(function (person) {
        const label = document.createElement("label");
        label.textContent =
            `${person}: ${SmartSplit.currencySymbol()} `;

        const input = document.createElement("input");
        input.type = "number";
        input.min = "0";
        input.step = "0.01";
        input.required = true;
        input.className = "unequal-amount";
        input.dataset.person = person;

        // Restore previous shares when displaying an existing expense.
        if (editingExpense && editingExpense.shares) {
            const storedName = Object.keys(editingExpense.shares).find(
                function (name) {
                    return name.toLowerCase() === person.toLowerCase();
                }
            );

            if (storedName) {
                input.value = editingExpense.shares[storedName];
            }
        }

        input.addEventListener("input", calculateUnequalTotal);

        unequalInputs.appendChild(label);
        unequalInputs.appendChild(input);
        unequalInputs.appendChild(document.createElement("br"));
        unequalInputs.appendChild(document.createElement("br"));
    });

    calculateUnequalTotal();
}


function calculateUnequalTotal() {
    const amount = Number(amountInput.value);

    const inputs = document.querySelectorAll(".unequal-amount");

    const total = Array.from(inputs).reduce(function (sum, input) {
        return sum + Number(input.value || 0);
    }, 0);

    splitResult.textContent =
        `Total: ${SmartSplit.money(total)} / ${SmartSplit.money(amount)}`;

    if (amount > 0 && Math.abs(total - amount) < 0.005) {
        splitResult.textContent += " - Split is valid";
    }
}


// =====================================================
// SPLIT METHOD EVENTS
// =====================================================

document.getElementById("equal").addEventListener("change", function () {
    unequalInputs.innerHTML = "";
    calculateEqualSplit();
});

document.getElementById("unequal").addEventListener("change", function () {
    splitResult.textContent = "";
    createUnequalInputs();
});

amountInput.addEventListener("input", function () {
    if (document.getElementById("equal").checked) {
        calculateEqualSplit();
    }

    if (document.getElementById("unequal").checked) {
        calculateUnequalTotal();
    }
});

groupSelect.addEventListener("change", function () {
    SmartSplit.selectGroup(groupSelect.value);
    loadGroupMembers();
});


// =====================================================
// READ RECEIPT
// =====================================================

function readReceipt(file) {
    return new Promise(function (resolve, reject) {
        if (!file) {
            resolve(null);
            return;
        }

        if (file.size > 2 * 1024 * 1024) {
            reject(new Error("Receipt must be smaller than 2 MB."));
            return;
        }

        const reader = new FileReader();

        reader.onload = function () {
            resolve({
                name: file.name,
                type: file.type,
                size: file.size,
                data: reader.result
            });
        };

        reader.onerror = function () {
            reject(new Error("Could not read receipt."));
        };

        reader.readAsDataURL(file);
    });
}


// =====================================================
// FILL EDIT FORM
// =====================================================

function fillEditForm(expense) {
    expenseNameInput.value = expense.expenseName || "";
    amountInput.value = expense.amount || "";
    dateInput.value = expense.date || "";
    categoryInput.value = expense.category || "";
    notesInput.value = expense.notes || "";

    groupSelect.value = String(expense.groupId);
    loadGroupMembers();

    paidBySelect.value = expense.paidBy || "";

    document.querySelectorAll('input[name="people"]').forEach(
        function (checkbox) {
            checkbox.checked = expense.people.some(function (person) {
                return person.toLowerCase() ===
                    checkbox.value.toLowerCase();
            });
        }
    );

    if (expense.splitMethod === "equal") {
        document.getElementById("equal").checked = true;
        calculateEqualSplit();
    } else if (expense.splitMethod === "unequal") {
        document.getElementById("unequal").checked = true;
        createUnequalInputs();
    }

    submitExpenseButton.textContent = "Save Changes";
    pageSubtitle.textContent = "Edit Expense";
}


// =====================================================
// SUBMIT EXPENSE
// =====================================================

form.addEventListener("submit", async function (event) {
    event.preventDefault();

    if (savingExpense) {
        return;
    }

    const groupId = groupSelect.value;
    const expenseName = expenseNameInput.value.trim();
    const amount = Number(amountInput.value);
    const paidBy = paidBySelect.value;
    const date = dateInput.value;
    const category = categoryInput.value;
    const notes = notesInput.value.trim();
    const people = getPeople();

    const splitMethod = document.querySelector(
        'input[name="split-method"]:checked'
    );

    if (!groupId) {
        alert("Please select a group.");
        return;
    }

    if (!expenseName || !Number.isFinite(amount) || amount <= 0) {
        alert("Enter a valid expense name and amount.");
        return;
    }

    if (!paidBy || !date || !splitMethod) {
        alert("Please complete the required fields.");
        return;
    }

    if (people.length === 0) {
        alert("Select at least one person involved.");
        return;
    }

    if (!people.some(function (person) {
        return person.toLowerCase() === paidBy.toLowerCase();
    })) {
        alert("The person who paid must be included in People Involved.");
        return;
    }

    const shares = {};

    if (splitMethod.value === "equal") {
        // Round shares to cents and distribute any remainder.
        const totalCents = Math.round(amount * 100);
        const baseCents = Math.floor(totalCents / people.length);
        const remainder = totalCents % people.length;

        people.forEach(function (person, index) {
            shares[person] =
                (baseCents + (index < remainder ? 1 : 0)) / 100;
        });
    } else {
        const inputs = Array.from(
            document.querySelectorAll(".unequal-amount")
        );

        if (inputs.length !== people.length) {
            alert("Recheck the unequal split amounts.");
            return;
        }

        let totalCents = 0;

        for (const input of inputs) {
            if (input.value.trim() === "") {
                alert(`Enter the share for ${input.dataset.person}.`);
                return;
            }

            const value = Number(input.value);

            if (!Number.isFinite(value) || value < 0) {
                alert("Shares must be valid non-negative amounts.");
                return;
            }

            const cents = Math.round(value * 100);
            shares[input.dataset.person] = cents / 100;
            totalCents += cents;
        }

        if (totalCents !== Math.round(amount * 100)) {
            alert("The unequal shares must equal the total expense.");
            return;
        }
    }

    let receipt = editingExpense ? editingExpense.receipt : null;

    try {
        if (receiptInput.files && receiptInput.files.length > 0) {
            receipt = await readReceipt(receiptInput.files[0]);
        }
    } catch (error) {
        alert(error.message);
        return;
    }

    const expense = {
        groupId: Number(groupId),
        expenseName: expenseName,
        amount: amount,
        paidBy: paidBy,
        date: date,
        category: category,
        people: people,
        splitMethod: splitMethod.value,
        shares: shares,
        notes: notes,
        receipt: receipt
    };

    savingExpense = true;
    submitExpenseButton.disabled = true;

    try {
        // Save to SQLite first.
        const result = await apiRequest(
            editingExpense
                ? `/expenses/${encodeURIComponent(editingExpense.id)}`
                : "/expenses",
            {
            method: editingExpense ? "PUT" : "POST",
            body: JSON.stringify(expense)
            }
        );

        // Use the ID assigned by SQLite.
        expense.id = result.id || editingExpense?.id;

        // Update local data once, only after backend success.
        const expenses = SmartSplit.expenses().filter(function (existing) {
            return String(existing.id) !== String(expense.id);
        });
        expenses.push(expense);
        SmartSplit.saveExpenses(expenses);

        SmartSplit.selectGroup(String(groupId));

        // Use the canonical total calculated by Flask.
        const groups = SmartSplit.groups();
        const group = groups.find(function (item) {
            return String(item.id) === String(groupId);
        });

        if (group) {
            const refreshedGroups = groups.map(function (item) {
                return String(item.id) === String(groupId)
                    ? {
                        ...item,
                        totalExpenses: Number(
                            result.total_expenses ?? item.totalExpenses ?? 0
                        )
                    }
                    : item;
            });

            SmartSplit.saveGroups(refreshedGroups);
        }

        // Reload backend data so the browser reflects SQLite.
        const latestExpenses = await apiRequest("/expenses");
        SmartSplit.saveExpenses(latestExpenses.map(normalizeExpense));

        localStorage.removeItem("editingExpenseId");

        alert("Expense saved successfully!");
        window.location.href = "group-details.html";

    } catch (error) {
        if (error.isAuthError) return; // already redirecting to login

        console.error("Expense save failed:", error);

        alert(
            "Could not complete the expense operation.\n\n" +
            error.message
        );
    } finally {
        savingExpense = false;
        submitExpenseButton.disabled = false;
    }
});


// =====================================================
// INITIALIZE PAGE
// =====================================================

async function initializeExpensePage() {
    submitExpenseButton.disabled = true;

    try {
        const { groups, expenses } = await loadBackendData();

        populateGroups(groups);

        if (groups.length === 0) {
            peopleContainer.textContent =
                "No groups found. Create a group first.";
            return;
        }

        if (editingExpenseId) {
            editingExpense = expenses.find(function (expense) {
                return String(expense.id) === String(editingExpenseId);
            });

            if (!editingExpense) {
                localStorage.removeItem("editingExpenseId");
                alert("This expense was not found in the backend.");
                window.location.href = "group-details.html";
                return;
            }

            fillEditForm(editingExpense);
        } else {
            const selectedGroupId = SmartSplit.selectedGroupId();

            if (selectedGroupId) {
                const matchingGroup = groups.find(function (group) {
                    return String(group.id) === String(selectedGroupId);
                });

                if (matchingGroup) {
                    groupSelect.value = String(matchingGroup.id);
                    loadGroupMembers();
                }
            }
        }

        console.log("Expense page initialized from Flask.");
    } catch (error) {
        if (error.isAuthError) return; // already redirecting to login

        console.error("Could not initialize expense page:", error);

        peopleContainer.textContent =
            "Could not load groups or expenses from Flask. " +
            "Check that the backend is running.";

        alert(
            "Could not load SmartSplit data from the backend.\n\n" +
            error.message
        );
    } finally {
        submitExpenseButton.disabled = false;
    }
}

initializeExpensePage();
