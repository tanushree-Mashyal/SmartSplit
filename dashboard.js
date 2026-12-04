"use strict";

const recentList = document.getElementById("recentExpenses");
function calculateDashboardBalances(expenses, settlements) {
    const currentEmail = (localStorage.getItem("smartsplitUserEmail") || "").toLowerCase();
    const balances = {};
    expenses.forEach(expense => {
        const payer = String(expense.paidBy || "").toLowerCase();
        if (!payer) return;
        (expense.people || []).forEach(person => {
            const name = String(person || "").toLowerCase();
            const shareKey = Object.keys(expense.shares || {}).find(key => key.toLowerCase() === name);
            const share = Number(shareKey ? expense.shares[shareKey] : 0);
            if (name === currentEmail && payer !== currentEmail) {
                balances[payer] = (balances[payer] || 0) + share;
            } else if (payer === currentEmail && name !== currentEmail) {
                balances[name] = (balances[name] || 0) - share;
            }
        });
    });
    settlements.forEach(row => {
        if (row.status !== "completed") return;
        const from = String(row.fromEmail || "").toLowerCase();
        const to = String(row.toEmail || "").toLowerCase();
        const amount = Number(row.amount || 0);
        if (to === currentEmail) balances[from] = (balances[from] || 0) + amount;
        else if (from === currentEmail) balances[to] = (balances[to] || 0) - amount;
    });
    const values = Object.values(balances);
    const owe = values.reduce((sum, balance) => sum + Math.max(0, balance), 0);
    const owed = values.reduce((sum, balance) => sum + Math.max(0, -balance), 0);
    return { owe, owed, net: owed - owe };
}

function renderRecentExpenses(expenses) {
    recentList.replaceChildren();
    const recent = expenses.slice(0, 5);
    if (!recent.length) {
        recentList.textContent = "No recent expenses.";
        return;
    }
    recent.forEach(expense => {
        const item = document.createElement("p");
        const payer = expense.paidBy ? ` · paid by ${expense.paidBy}` : "";
        item.textContent = `${expense.expenseName || "Expense"}${payer} · ${SmartSplit.money(expense.amount)} · ${expense.date || ""}`;
        recentList.appendChild(item);
    });
}

async function loadDashboard() {
    const status = document.getElementById("dashboardDataStatus");
    try {
        const [user, expenses] = await Promise.all([
            api("/auth/me"), api("/expenses")
        ]);
        localStorage.setItem("smartsplitUserEmail", user.user.email);
        let settlements = [];
        try {
            settlements = await api("/settlements");
            status.textContent = "";
        } catch (error) {
            status.textContent = "Expenses loaded. Restart Flask to load saved settlement records.";
            console.warn("Saved settlements are unavailable:", error);
        }
        SmartSplit.saveExpenses(expenses);
        SmartSplit.saveSettlements(settlements);
        renderRecentExpenses(expenses);

        const balances = calculateDashboardBalances(expenses, settlements);
        document.getElementById("totalOwe").textContent = SmartSplit.money(balances.owe);
        document.getElementById("totalOwed").textContent = SmartSplit.money(balances.owed);
        document.getElementById("netBalance").textContent = balances.net >= 0
            ? `You should receive ${SmartSplit.money(balances.net)}`
            : `You need to pay ${SmartSplit.money(Math.abs(balances.net))}`;
    } catch (error) {
        console.error("Could not load dashboard data from the database:", error);
        status.textContent = `Could not load dashboard data: ${error.message}`;
        recentList.textContent = "Could not load recent expenses.";
    }
}

loadDashboard();
