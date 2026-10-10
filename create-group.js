// ===============================
// SmartSplit - Create Group
// ===============================

const createGroupForm =
    document.getElementById("createGroupForm");

const membersInput =
    document.getElementById("members");

const memberInputs =
    document.getElementById("memberInputs");


// ===============================
// CREATE MEMBER NAME FIELDS
// ===============================

membersInput.addEventListener("input", function () {

    const count = parseInt(membersInput.value);

    memberInputs.innerHTML = "";

    if (isNaN(count) || count < 1) {
        return;
    }

    for (let i = 1; i <= count; i++) {

        const label = document.createElement("label");

        label.textContent = "Member " + i + " Name";

        const input = document.createElement("input");

        input.type = "text";
        input.placeholder = "Enter member " + i + " name";
        input.className = "member-name";
        input.required = true;

        memberInputs.appendChild(label);
        memberInputs.appendChild(input);
    }

});


// ===============================
// CREATE GROUP
// ===============================

createGroupForm.addEventListener("submit", async function (event) {

    event.preventDefault();

    const groupName =
        document.getElementById("groupName").value.trim();

    const members =
        parseInt(membersInput.value);

    const memberNameInputs =
        document.querySelectorAll(".member-name");

    const memberNames = [];

    memberNameInputs.forEach(function (input) {

        memberNames.push(input.value.trim());

    });


    // ===============================
    // VALIDATION
    // ===============================

    if (groupName === "" || members < 1) {

        alert("Please enter valid group details.");

        return;
    }


    // ===============================
    // CREATE GROUP OBJECT
    // ===============================

    const newGroup = {

        id: Date.now(),

        name: groupName,

        members: members,

        memberNames: memberNames,

        totalExpenses: 0

    };


    // ===============================
    // SAVE GROUP TO LOCALSTORAGE
    // ===============================

    let groups =
        JSON.parse(localStorage.getItem("groups")) || [];

    groups.push(newGroup);

    localStorage.setItem(
        "groups",
        JSON.stringify(groups)
    );


    
    // ===============================
    // SAVE GROUP TO FLASK BACKEND
    // ===============================

    try {
        const response = await fetch(
            "http://127.0.0.1:5000/api/groups",
            {
                method: "POST",

                headers: {
                    "Content-Type": "application/json"
                },

                body: JSON.stringify({
                    name: groupName,
                    members: members
                })
            }
        );

        if (!response.ok) {
            throw new Error("Could not save group to Flask");
        }

        const data = await response.json();

// Update the local group with the database ID
const savedGroups =
    JSON.parse(localStorage.getItem("groups")) || [];

const savedGroup = savedGroups.find(
    group => group.name === groupName
);

if (savedGroup) {
    savedGroup.id = data.id;

    localStorage.setItem(
        "groups",
        JSON.stringify(savedGroups)
    );
}

console.log("Group saved in database:", data);

    } catch (error) {
        console.error("Flask error:", error);

        alert(
            "Group saved locally, but could not be saved to the database."
        );
    }

    // ===============================
    // SUCCESS
    // ===============================

    alert("Group created successfully!");

    window.location.href = "group.html";

});