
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

         // DELETE GROUP
         const deleteButton =
             card.querySelector(".delete-group-button");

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
                     `http://127.0.0.1:5000/api/groups/${encodeURIComponent(group.id)}`,
                     { method: "DELETE" }
                 );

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
 }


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
             "http://127.0.0.1:5000/api/groups"
         );

         if (!response.ok) {
             throw new Error("Could not fetch groups.");
         }

         const backendGroups = await response.json();
         const localGroups = SmartSplit.groups();

         // Keep local data while merging records from Flask
         const mergedGroups = [...localGroups];

         backendGroups.forEach(function (backendGroup) {

             const existingGroup = mergedGroups.find(
                 function (group) {
                     return String(group.id) ===
                         String(backendGroup.id);
                 }
             );

             if (existingGroup) {
                 existingGroup.id = backendGroup.id;
                 existingGroup.name = backendGroup.name;
                 existingGroup.members = backendGroup.members;

                 existingGroup.totalExpenses =
                     existingGroup.totalExpenses ??
                     backendGroup.total_expenses ??
                     0;

             } else {
                 mergedGroups.push({
                     id: backendGroup.id,
                     name: backendGroup.name,
                     members: backendGroup.members,
                     memberNames: [],
                     totalExpenses:
                         backendGroup.total_expenses || 0
                 });
             }
         });

         localStorage.setItem(
             "groups",
             JSON.stringify(mergedGroups)
         );

         renderSmartSplit();

         console.log("Groups loaded from Flask.");

     } catch (error) {
         console.error(
             "Could not load groups from Flask:",
             error
         );

         // Preserve existing localStorage display if Flask is unavailable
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
