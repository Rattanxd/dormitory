
// Creates a shorter way of selecting HTML elements by their ID.
//
// Instead of writing document.getElementById('search'),
// we can simply write $('search').
//
// This is an arrow function that receives an ID
// and returns the corresponding HTML element.
const $ = id => document.getElementById(id);


// ========================================
// GLOBAL VARIABLES
// ========================================

// These variables are declared outside functions so that
// multiple functions can access and modify them.

// Stores the currently logged-in user's information.
// Null means that no user is currently assigned.
let user = null;

// Stores the name of the currently selected database table.
// The rental records are displayed by default.
let table = 'rents';

// Stores the records retrieved from the backend.
let rows = [];

// Stores the ID of the record currently being edited.
// Null means the user is creating a new record instead.
let editing = null;

// Arrays that temporarily store tenant and room information.
// They are used to display names instead of database IDs.
let tenants = [];
let rooms = [];


// ========================================
// TABLE CONFIGURATION
// ========================================

// This object defines the fields displayed for each module.
// Each property contains an array of database column names.
//
// The system uses this configuration to automatically generate
// table columns and input forms without repeating the same code.
const schema = {

    rooms: [
        'room_no',
        'rate'
    ],

    tenants: [
        'name',
        'email',
        'phone',
        'room_id'
    ],

    rents: [
        'tenant_id',
        'billing_month',
        'amount',
        'paid'
    ],

    tickets: [
        'tenant_id',
        'issue',
        'status'
    ],

    rules: [
        'rule_text'
    ]
};


// Stores readable names for the navigation buttons.
// The property names correspond to the database table names.
const names = {
    rooms: 'Rooms',
    tenants: 'Tenants',
    rents: 'Rent payments',
    tickets: 'Maintenance',
    rules: 'House rules'
};


// ========================================
// RENT CLASS
// ========================================

// A class is a blueprint used to create objects.
//
// The Rent class groups rental information and the operations
// related to that information.
//
// Instead of repeating balance and payment status calculations
// throughout the system, we can reuse the methods of this class.
class Rent {

    // The constructor automatically executes when a new
    // Rent object is created.
    //
    // The record parameter receives a rental record
    // retrieved from the database.
    constructor(record) {

        // Stores the total rental amount as a number.
        this.amount = Number(record.amount);

        // Stores the amount already paid by the tenant.
        this.paid = Number(record.paid);
    }


    // A method is a function that belongs to a class.
    // This method calculates and returns the unpaid balance.
    balance() {

        return this.amount - this.paid;
    }


    // Determines the payment status using conditional statements.
    paymentStatus() {

        // The rent is fully paid when the amount paid
        // is equal to or greater than the required amount.
        if (this.paid >= this.amount) {

            return 'Paid';
        }

        // A payment is partial when the tenant has paid
        // something but has not completed the total amount.
        else if (this.paid > 0) {

            return 'Partial';
        }

        // If no payment has been made, the status is pending.
        else {

            return 'Pending';
        }
    }
}


// ========================================
// HELPER FUNCTIONS
// ========================================

// Converts a numeric amount into Philippine peso format.
// The amount parameter is local to this function.
//
// Example: 2500 becomes ₱2,500.00.
function money(amount) {

    return '₱' + Number(amount).toLocaleString('en-PH', {
        minimumFractionDigits: 2
    });
}


// Creates a Rent object from the given database record.
//
// The new keyword creates an instance of the Rent class.
// The paymentStatus() method determines the status of that object.
function status(record) {

    const rent = new Rent(record);

    return rent.paymentStatus();
}


// Checks the role of the currently logged-in user.
//
// This function returns a Boolean value:
// true for admin and false for tenant.
function admin() {

    return user !== null && user.role === 'admin';
}


// ========================================
// API COMMUNICATION
// ========================================

// Sends HTTP requests from the frontend to the Express backend.
//
// The path parameter identifies the API endpoint.
// The method parameter identifies the operation to perform.
// The body parameter contains the information being submitted.
//
// GET is the default method because most requests retrieve data.
async function api(path, method = 'GET', body) {

    // Creates an object containing the request configuration.
    const options = {

        method: method,

        headers: {
            'Content-Type': 'application/json'
        }
    };

    // If information needs to be submitted, converts the
    // JavaScript object into JSON text.
    if (body) {

        options.body = JSON.stringify(body);
    }

    // fetch() sends an HTTP request to the backend.
    // await waits until the server sends a response.
    const response = await fetch('/api/' + path, options);

    // Declares a local variable to store the server response.
    let data;

    // Attempts to convert the response into a JavaScript object.
    try {

        data = await response.json();

    }

    // Executes if the response cannot be converted into JSON.
    // This handles responses that contain plain text or other formats.
    catch (error) {

        data = {
            error: response.statusText
        };
    }

    // Checks whether the HTTP request was unsuccessful.
    // Throw creates an exception containing the error message.
    if (!response.ok) {

        throw new Error(data.error || 'Request failed');
    }

    // Returns the retrieved information to the calling function.
    return data;
}


// Receives a function and returns another function
// that includes error handling.
//
// This allows different buttons and forms to reuse
// the same try-catch logic.
function run(fn) {

    return async (...args) => {

        try {

            // Clears the previous error or success message.
            $('message').textContent = '';

            // Executes the function passed as a parameter.
            // The spread operator forwards its arguments.
            await fn(...args);

        }

        // Displays an error if the operation fails.
        catch (error) {

            $('message').textContent = error.message;
        }
    };
}


// ========================================
// HTML ELEMENT FUNCTIONS
// ========================================

// Creates a button dynamically using JavaScript.
//
// text contains the label displayed on the button.
// fn contains the function to execute when clicked.
// parent identifies where the button will be placed.
function button(text, fn, parent) {

    // Creates a new HTML button element.
    const btn = document.createElement('button');

    // Prevents the button from automatically submitting a form.
    btn.type = 'button';

    // Assigns the button's visible label.
    btn.textContent = text;

    // Registers an event handler that executes when clicked.
    btn.onclick = run(fn);

    // Adds the button to the selected HTML element.
    parent.append(btn);

    return btn;
}


// Creates a table cell containing the given information.
// The default tag is td, which represents a regular table cell.
//
// Passing th instead creates a table heading.
function cell(row, text, tag = 'td') {

    const element = document.createElement(tag);

    // textContent displays values as text rather than HTML.
    // This helps prevent user-entered HTML from being executed.
    element.textContent = text;

    // Adds the new cell to the table row.
    row.append(element);

    return element;
}


// Converts database values into more understandable information.
// For example, it displays a tenant's name instead of their ID.
function display(field, value) {

    // Checks whether the current field contains a tenant ID.
    if (field === 'tenant_id') {

        // find() searches the tenants array and returns
        // the first object with a matching ID.
        const tenant = tenants.find(
            tenant => tenant.id === Number(value)
        );

        // Displays the tenant's name if the tenant was found.
        // Otherwise, displays the original ID.
        return tenant?.name || value;
    }

    // Checks whether the current field contains a room ID.
    if (field === 'room_id') {

        // Searches for the corresponding room object.
        const room = rooms.find(
            room => room.id === Number(value)
        );

        return room?.room_no || value;
    }

    // Formats fields that contain monetary values.
    if (['amount', 'paid', 'rate'].includes(field)) {

        return money(value);
    }

    // Returns the original value for other fields.
    // Null and undefined values are displayed as empty strings.
    return value ?? '';
}


// ========================================
// START THE DASHBOARD
// ========================================

// Executes after the user successfully logs in.
// The account parameter contains the user object
// returned by the backend.
async function start(account) {

    // Stores the account in the global user variable
    // so other functions can access it.
    user = account;

    // Hides the login interface.
    $('login').hidden = true;

    // Displays the main system and logout button.
    $('workspace').hidden = false;
    $('logout').hidden = false;

    // Displays the current user's name and role.
    $('identity').textContent =
        user.name + ' · ' + user.role;

    // Removes any previously created navigation buttons.
    $('nav').replaceChildren();

    // Stores the navigation modules available to the user.
    let menu;

    // Object.keys() returns an array containing all
    // property names of the schema object.
    // Admins are allowed to access all modules.
    if (admin()) {

        menu = Object.keys(schema);
    }

    // Tenants can only access their permitted modules.
    else {

        menu = ['rents', 'tickets', 'rules'];
    }

    // A for-of loop visits every element inside the menu array.
    // It creates a navigation button for each available module.
    for (const item of menu) {

        // The arrow function calls load(item) when clicked,
        // rather than executing immediately.
        button(
            names[item],
            () => load(item),
            $('nav')
        );
    }

    // Automatically opens the rental records after logging in.
    await load('rents');
}


// ========================================
// LOAD DATABASE RECORDS
// ========================================

// Retrieves the information needed by the selected module.
// The selectedTable parameter identifies which table to display.
async function load(selectedTable) {

    // Updates the global table variable.
    table = selectedTable;

    // Resets the editing state when changing modules.
    editing = null;

    // Hides the editing form and clears the search input.
    $('editor').hidden = true;
    $('search').value = '';

    // Admins need the tenant and room records
    // to display readable names and create dropdown options.
    if (admin()) {

        tenants = await api('tenants');

        rooms = await api('rooms');
    }

    // Retrieves records from the currently selected database table.
    // Since no method is provided, api() uses GET by default.
    rows = await api(table);

    // Updates the heading to match the selected module.
    $('heading').textContent = names[table];

    // Removes buttons belonging to the previously selected module.
    $('actions').replaceChildren();

    // Admins can add any allowed record.
    // Tenants can only add maintenance tickets.
    if (admin() || table === 'tickets') {

        button(
            'Add record',
            () => edit(),
            $('actions')
        );
    }

    // The monthly invoice button is only available to the admin
    // while viewing the rental records.
    if (admin() && table === 'rents') {

        button('Generate monthly invoices', async () => {

            // Sends a POST request to generate the monthly records.
            await api('bill', 'POST');

            // Retrieves the updated records after generation.
            await load(table);

        }, $('actions'));
    }


    // ========================================
    // DASHBOARD CALCULATIONS
    // ========================================

    // Stores the rental records used for calculating statistics.
    let rents;

    // Reuses the records already retrieved if the rents module
    // is currently selected.
    if (table === 'rents') {

        rents = rows;
    }

    // Otherwise, makes another API request for rental records.
    else {

        rents = await api('rents');
    }

    // Creates a date formatter using Philippine time.
    const date = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Asia/Manila',
        year: 'numeric',
        month: '2-digit'
    });

    // Separates the formatted date into individual components.
    const parts = date.formatToParts(new Date());

    // Retrieves the year component from the date.
    const year = parts.find(
        part => part.type === 'year'
    ).value;

    // Retrieves the month component from the date.
    const month = parts.find(
        part => part.type === 'month'
    ).value;

    // Combines the year and month into a YYYY-MM string.
    const currentMonth = year + '-' + month;

    // filter() creates a new array containing only rental records
    // that belong to the current month.
    //
    // The original rents array remains unchanged.
    const current = rents.filter(record => {

        return record.billing_month.startsWith(currentMonth);
    });

    // Initializes the variables used for accumulating totals.
    // These are local variables because they are only needed
    // when calculating the dashboard statistics.
    let expected = 0;
    let collected = 0;
    let outstanding = 0;

    // Visits every rental record for the current month.
    for (const record of current) {

        // Creates a Rent object using the current record.
        const rent = new Rent(record);

        // The += operator adds the current amount
        // to the previously accumulated total.
        expected += rent.amount;

        collected += rent.paid;

        // Calls the class method to calculate the unpaid amount.
        outstanding += rent.balance();
    }

    // Stores dashboard information in a nested array.
    // Each inner array contains a label and its corresponding value.
    const stats = [
        ['Current month invoices', current.length],
        ['Expected rent', money(expected)],
        ['Collected', money(collected)],
        ['Outstanding', money(outstanding)]
    ];

    // Removes the previous dashboard statistics.
    $('stats').replaceChildren();

    // Array destructuring separates each inner array
    // into its label and value.
    for (const [label, value] of stats) {

        // Creates the HTML elements for the statistic card.
        const card = document.createElement('div');

        const number = document.createElement('strong');

        // Displays the calculated statistic.
        number.textContent = value;

        // Adds the value and label to the card.
        card.append(number, label);

        // Adds the completed card to the dashboard.
        $('stats').append(card);
    }

    // Calls render() to display the retrieved database records.
    render();
}


// ========================================
// READ - DISPLAY TABLE RECORDS
// ========================================

// Displays the records stored in the global rows array.
// It also applies the search filter and creates action buttons.
function render() {

    // Selects the HTML table where records will be displayed.
    const target = $('records');

    // Removes the previous table contents to avoid duplicates
    // whenever records are refreshed.
    target.replaceChildren();

    // Creates a row for the table headings.
    const head = target.insertRow();

    // The spread operator copies the configured fields
    // into a new array that also contains the ID column.
    const columns = ['id', ...schema[table]];

    // Adds an extra column for the calculated payment status.
    // The payment status is computed rather than stored separately.
    if (table === 'rents') {

        columns.push('payment status');
    }

    // Adds a column for Edit, Delete, Invoice, and Remind buttons.
    columns.push('Actions');

    // Creates a heading cell for every column.
    for (const field of columns) {

        // Replaces underscores with spaces for easier reading.
        cell(
            head,
            field.replaceAll('_', ' '),
            'th'
        );
    }


    // ========================================
    // SEARCH FUNCTIONALITY
    // ========================================

    // Retrieves the search input and converts it to lowercase.
    // This makes the search case-insensitive.
    const searchText = $('search').value.toLowerCase();

    // filter() returns only records that match the search input.
    const matchingRows = rows.filter(record => {

        // Object.values() retrieves all values from the record.
        // join() combines those values into a single string.
        const rawText = Object.values(record)
            .join(' ')
            .toLowerCase();

        // Converts IDs and monetary values into their displayed format
        // so users can also search using tenant names or room numbers.
        const displayText = schema[table]
            .map(field => display(field, record[field]))
            .join(' ')
            .toLowerCase();

        // A record is included when either its original values
        // or its displayed values contain the search text.
        return rawText.includes(searchText) ||
               displayText.includes(searchText);
    });


    // ========================================
    // DISPLAY MATCHING RECORDS
    // ========================================

    // Creates one table row for every matching database record.
    for (const record of matchingRows) {

        const row = target.insertRow();

        // Displays the primary key of the current record.
        cell(row, record.id);

        // Creates a cell for every configured database field.
        for (const field of schema[table]) {

            // Uses display() to format names, room numbers,
            // and monetary values before showing them.
            cell(row, display(field, record[field]));
        }

        // Only rental records need a payment status column.
        if (table === 'rents') {

            // Calls the status() function, which uses the Rent class.
            const paymentStatus = status(record);

            // Assigns a CSS class based on the payment status.
            // This allows Paid, Partial, and Pending to have
            // different visual styles.
            cell(row, paymentStatus).className =
                paymentStatus.toLowerCase();
        }

        // Creates a cell where the action buttons will be placed.
        const actions = cell(row, '');


        // ========================================
        // EDIT AND DELETE BUTTONS
        // ========================================

        // Only admins are allowed to edit and delete records.
        if (admin()) {

            // Passes the selected record to edit().
            // The existing values will appear inside the form.
            button('Edit', () => {

                edit(record);

            }, actions);


            // Executes when the Delete button is clicked.
            button('Delete', async () => {

                // confirm() displays a confirmation dialog
                // and returns true or false.
                const confirmed = confirm(
                    'Delete this record? Tenant deletion also removes related rent and tickets.'
                );

                // Only sends the DELETE request if confirmed.
                if (confirmed) {

                    // Combines the table name and record ID
                    // to identify the record to delete.
                    await api(
                        table + '/' + record.id,
                        'DELETE'
                    );

                    // Refreshes the records after deletion.
                    await load(table);
                }

            }, actions);
        }


        // ========================================
        // INVOICE AND REMINDER BUTTONS
        // ========================================

        // These buttons are only relevant to rental records.
        if (table === 'rents') {

            // Passes the selected rental record to the invoice function.
            button('Invoice', () => {

                invoice(record);

            }, actions);

            // The reminder button is only shown to admins
            // and only for rental records that are not fully paid.
            if (admin() && status(record) !== 'Paid') {

                button('Remind', async () => {

                    // Sends the rental record ID to the reminder API.
                    await api(
                        'remind/' + record.id,
                        'POST'
                    );

                    // Displays a message after successful email delivery
                    // to the configured mail transport.
                    $('message').textContent =
                        'Reminder sent.';

                }, actions);
            }
        }
    }
}


// ========================================
// CREATE AND UPDATE FORM
// ========================================

// Generates a form for adding or editing a database record.
//
// If no record is passed, the default value is an empty object.
// An empty object represents the creation of a new record.
function edit(record = {}) {

    // Stores the existing ID when editing a record.
    // If there is no ID, the system treats it as a new record.
    editing = record.id || null;

    // Retrieves the HTML form.
    const form = $('editor');

    // Removes previously generated input fields.
    form.replaceChildren();

    // Makes the form visible.
    form.hidden = false;

    // Stores the fields that should appear in the form.
    let fields;

    // Admins can modify all configured fields.
    if (admin()) {

        fields = schema[table];
    }

    // Tenants only need to enter their maintenance issue.
    // Their ID and ticket status are assigned by the backend.
    else {

        fields = ['issue'];
    }

    // Creates an input element for each field in the array.
    // This avoids writing a separate HTML form for every module.
    for (const field of fields) {

        // Creates the label for the current input field.
        const label = document.createElement('label');

        label.textContent = field.replaceAll('_', ' ');

        // Stores the input element that will be created.
        let input;

        // Null means that the field does not require a dropdown.
        let options = null;

        // Creates dropdown options using registered tenants.
        if (field === 'tenant_id') {

            // map() converts each tenant object
            // into an array containing its ID and name.
            options = tenants.map(tenant => {

                return [tenant.id, tenant.name];
            });
        }

        // Creates dropdown options using registered rooms.
        else if (field === 'room_id') {

            options = rooms.map(room => {

                return [room.id, room.room_no];
            });
        }

        // Defines the allowed maintenance ticket statuses.
        else if (field === 'status') {

            options = [
                ['Open', 'Open'],
                ['In progress', 'In progress'],
                ['Resolved', 'Resolved']
            ];
        }


        // ========================================
        // DROPDOWN INPUTS
        // ========================================

        // If options exist, creates a select element.
        if (options) {

            input = document.createElement('select');

            // Creates an option for every available value.
            // Destructuring separates the stored value
            // from the name displayed to the user.
            for (const [value, name] of options) {

                const option = document.createElement('option');

                // The value is submitted to the backend.
                option.value = value;

                // The text is displayed to the user.
                option.textContent = name;

                input.append(option);
            }
        }


        // ========================================
        // REGULAR INPUTS
        // ========================================

        else {

            input = document.createElement('input');

            // A switch statement chooses the input type
            // based on the current database field.
            //
            // This avoids writing several separate conditions
            // when comparing the same variable.
            switch (field) {

                // These three fields share the same input settings.
                case 'amount':
                case 'paid':
                case 'rate':

                    input.type = 'number';

                    // Prevents entering negative values in the form.
                    input.min = 0;

                    // Allows decimal monetary values.
                    input.step = '0.01';

                    // Stops the switch from executing the next case.
                    break;


                // Provides a month and year selector.
                case 'billing_month':

                    input.type = 'month';

                    break;


                // Provides basic browser email validation.
                case 'email':

                    input.type = 'email';

                    break;


                // Executes when none of the other cases match.
                default:

                    input.type = 'text';

                    break;
            }
        }

        // The input name must match the corresponding database field.
        // FormData uses this name when collecting submitted values.
        input.name = field;

        // All fields except phone number are required.
        input.required = field !== 'phone';

        // If the record already contains a value,
        // displays that value inside the input.
        if (record[field] != null) {

            // The month input requires YYYY-MM rather than
            // the full database date YYYY-MM-DD.
            if (field === 'billing_month') {

                input.value = record[field].slice(0, 7);
            }

            else {

                input.value = record[field];
            }
        }

        // New rental records have an initial payment of zero.
        else if (field === 'paid') {

            input.value = 0;
        }

        // Places the input inside its label.
        label.append(input);

        // Adds the label and input to the form.
        form.append(label);
    }


    // ========================================
    // FORM BUTTONS
    // ========================================

    // Creates the Save button.
    const save = document.createElement('button');

    // A submit button triggers the form's onsubmit event.
    save.type = 'submit';

    save.textContent = 'Save';

    form.append(save);

    // Creates a Cancel button that hides the form
    // without saving any information.
    button('Cancel', () => {

        form.hidden = true;

    }, form);
}


// ========================================
// SAVE FORM INFORMATION
// ========================================

// Registers an event handler for the form submission.
// This function executes when the Save button is clicked.
$('editor').onsubmit = run(async event => {

    // Prevents the browser's default form submission.
    // JavaScript will send the information through the API instead.
    event.preventDefault();

    // FormData retrieves all named input values from the form.
    // Object.fromEntries() converts them into a JavaScript object.
    const data = Object.fromEntries(
        new FormData(event.target)
    );

    // Converts the selected month into a complete MySQL date.
    if (data.billing_month) {

        data.billing_month += '-01';
    }

    // If editing contains a record ID, the user is updating
    // an existing record rather than creating a new one.
    if (editing) {

        // PUT sends the updated information to the backend.
        // The record ID identifies which record should be modified.
        await api(
            table + '/' + editing,
            'PUT',
            data
        );
    }

    // If editing does not contain an ID, creates a new record.
    else {

        // POST sends the new information to the backend.
        await api(
            table,
            'POST',
            data
        );
    }

    // Retrieves the latest database records after saving.
    // This updates the interface without manually refreshing
    // the entire browser page.
    await load(table);
});


// ========================================
// PRINT RENTAL INVOICE
// ========================================

// Generates a printable invoice using the selected rental record.
function invoice(record) {

    // Opens a separate browser window for the invoice.
    const page = window.open('', '_blank');

    // If the browser blocks the popup, generates an exception.
    if (!page) {

        throw new Error('Allow popups to print invoices');
    }

    // Sets the title of the invoice window.
    page.document.title = 'Rent invoice ' + record.id;

    // Creates the main invoice heading.
    const heading = page.document.createElement('h1');

    heading.textContent =
        'Dormitory rent invoice #' + record.id;

    page.document.body.append(heading);

    // Stores the name of the tenant receiving the invoice.
    let tenantName;

    // The admin can retrieve the tenant name using the tenant ID.
    if (admin()) {

        tenantName = display('tenant_id', record.tenant_id);
    }

    // A logged-in tenant uses their own name.
    else {

        tenantName = user.name;
    }

    // Creates a Rent object to reuse its balance
    // and payment status methods.
    const rent = new Rent(record);

    // Stores each piece of invoice information in an array.
    const details = [

        'Tenant: ' + tenantName,

        'Billing month: ' +
        record.billing_month.slice(0, 7),

        'Amount: ' + money(rent.amount),

        'Paid: ' + money(rent.paid),

        'Balance: ' + money(rent.balance()),

        'Status: ' + rent.paymentStatus()
    ];

    // Creates a paragraph for every detail in the array.
    for (const detail of details) {

        const paragraph =
            page.document.createElement('p');

        paragraph.textContent = detail;

        // Adds the paragraph to the invoice document.
        page.document.body.append(paragraph);
    }

    // Opens the browser's print dialog.
    // The user can print the invoice or save it as a PDF.
    page.print();
}


// ========================================
// EVENT HANDLING
// ========================================

// Executes render() whenever the search input changes.
// The function is passed without parentheses so that
// it runs only when the input event occurs.
$('search').oninput = render;


// Handles the submission of the login form.
$('loginForm').onsubmit = run(async event => {

    // Prevents the default browser form submission.
    event.preventDefault();

    // Collects the email and password entered by the user.
    const data = Object.fromEntries(
        new FormData(event.target)
    );

    // Sends the login credentials to the backend using POST.
    // The backend validates the information and returns a user object.
    const account = await api(
        'login',
        'POST',
        data
    );

    // Calls start() with the authenticated account
    // to display the main system interface.
    await start(account);
});


// Handles the logout button's click event.
$('logout').onclick = run(async () => {

    // Requests the backend to destroy the current login session.
    await api('logout', 'POST');

    // Reloads the page and returns the user to the login interface.
    location.reload();
});


// Checks whether the user already has an active session
// when the website is opened or refreshed.
//
// then() executes start() if the request is successful.
// catch() handles a failed request.
//
// If no active session exists, the login interface remains visible.
api('me')
    .then(start)
    .catch(() => {});
