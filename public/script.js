
const $ = id => document.getElementById(id);

// Global variables for the current user and selected module
let user = null;
let table = 'rents';
let rows = [];
let editing = null;
let tenants = [];
let rooms = [];


// Defines the fields used in tables and forms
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

const names = {
    rooms: 'Rooms',
    tenants: 'Tenants',
    rents: 'Rent payments',
    tickets: 'Maintenance',
    rules: 'House rules'
};


// Rent class for handling payment calculations
class Rent {
    constructor(record) {
        this.amount = Number(record.amount);
        this.paid = Number(record.paid);
    }

    // Calculates the remaining balance
    balance() {
        return this.amount - this.paid;
    }

    paymentStatus() {
        if (this.paid >= this.amount) {
            return 'Paid';
        }

        else if (this.paid > 0) {
            return 'Partial';
        }

        else {
            return 'Pending';
        }
    }
}


// Helper functions

// Formats amounts into Philippine pesos
function money(amount) {
    return '₱' + Number(amount).toLocaleString('en-PH', {
        minimumFractionDigits: 2
    });
}

function status(record) {
    const rent = new Rent(record);

    return rent.paymentStatus();
}

function admin() {
    return user !== null && user.role === 'admin';
}


// Sends HTTP requests to the backend
async function api(path, method = 'GET', body) {
    const options = {
        method: method,
        headers: {
            'Content-Type': 'application/json'
        }
    };

    if (body) {
        options.body = JSON.stringify(body);
    }

    const response = await fetch('/api/' + path, options);

    let data;

    // Handles responses that are not in JSON format
    try {
        data = await response.json();
    }

    catch (error) {
        data = {
            error: response.statusText
        };
    }

    if (!response.ok) {
        throw new Error(data.error || 'Request failed');
    }

    return data;
}


// Reusable error handling for buttons and forms
function run(fn) {
    return async (...args) => {
        try {
            $('message').textContent = '';

            await fn(...args);
        }

        catch (error) {
            $('message').textContent = error.message;
        }
    };
}


// Creates a button with its corresponding click event
function button(text, fn, parent) {
    const btn = document.createElement('button');

    btn.type = 'button';
    btn.textContent = text;
    btn.onclick = run(fn);

    parent.append(btn);

    return btn;
}


// Creates a table cell or heading
function cell(row, text, tag = 'td') {
    const element = document.createElement(tag);

    element.textContent = text;

    row.append(element);

    return element;
}


// Formats database values for display
function display(field, value) {
    // Displays the tenant name instead of the ID
    if (field === 'tenant_id') {
        const tenant = tenants.find(
            tenant => tenant.id === Number(value)
        );

        return tenant?.name || value;
    }

    if (field === 'room_id') {
        const room = rooms.find(
            room => room.id === Number(value)
        );

        return room?.room_no || value;
    }

    if (['amount', 'paid', 'rate'].includes(field)) {
        return money(value);
    }

    return value ?? '';
}


// Displays the main interface after login
async function start(account) {
    user = account;

    $('login').hidden = true;
    $('workspace').hidden = false;
    $('logout').hidden = false;

    $('identity').textContent =
        user.name + ' · ' + user.role;

    $('nav').replaceChildren();

    let menu;

    // Navigation depends on the user's role
    if (admin()) {
        menu = Object.keys(schema);
    }

    else {
        menu = ['rents', 'tickets', 'rules'];
    }

    for (const item of menu) {
        button(
            names[item],
            () => load(item),
            $('nav')
        );
    }

    await load('rents');
}


// Retrieves and displays records from the selected module
async function load(selectedTable) {
    table = selectedTable;
    editing = null;

    $('editor').hidden = true;
    $('search').value = '';

    if (admin()) {
        tenants = await api('tenants');
        rooms = await api('rooms');
    }

    rows = await api(table);

    $('heading').textContent = names[table];
    $('actions').replaceChildren();

    // Controls which users can add records
    if (admin() || table === 'tickets') {
        button(
            'Add record',
            () => edit(),
            $('actions')
        );
    }

    if (admin() && table === 'rents') {
        button('Generate monthly invoices', async () => {
            await api('bill', 'POST');

            await load(table);
        }, $('actions'));
    }


    // Dashboard statistics

    let rents;

    if (table === 'rents') {
        rents = rows;
    }

    else {
        rents = await api('rents');
    }

    // Gets the current billing month
    const date = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Asia/Manila',
        year: 'numeric',
        month: '2-digit'
    });

    const parts = date.formatToParts(new Date());

    const year = parts.find(
        part => part.type === 'year'
    ).value;

    const month = parts.find(
        part => part.type === 'month'
    ).value;

    const currentMonth = year + '-' + month;

    // Filters rental records for the current month
    const current = rents.filter(record => {
        return record.billing_month.startsWith(currentMonth);
    });

    let expected = 0;
    let collected = 0;
    let outstanding = 0;

    // Calculates totals using the Rent class
    for (const record of current) {
        const rent = new Rent(record);

        expected += rent.amount;
        collected += rent.paid;
        outstanding += rent.balance();
    }

    const stats = [
        ['Current month invoices', current.length],
        ['Expected rent', money(expected)],
        ['Collected', money(collected)],
        ['Outstanding', money(outstanding)]
    ];

    $('stats').replaceChildren();

    // Generates the dashboard statistic cards
    for (const [label, value] of stats) {
        const card = document.createElement('div');
        const number = document.createElement('strong');

        number.textContent = value;

        card.append(number, label);

        $('stats').append(card);
    }

    render();
}


// READ - Displays records in the HTML table

function render() {
    const target = $('records');

    target.replaceChildren();

    const head = target.insertRow();
    const columns = ['id', ...schema[table]];

    if (table === 'rents') {
        columns.push('payment status');
    }

    columns.push('Actions');

    // Generates table headings based on the selected module
    for (const field of columns) {
        cell(
            head,
            field.replaceAll('_', ' '),
            'th'
        );
    }

    const searchText = $('search').value.toLowerCase();

    // Filters records using raw and formatted values
    const matchingRows = rows.filter(record => {
        const rawText = Object.values(record)
            .join(' ')
            .toLowerCase();

        const displayText = schema[table]
            .map(field => display(field, record[field]))
            .join(' ')
            .toLowerCase();

        return rawText.includes(searchText) ||
               displayText.includes(searchText);
    });

    // Creates a table row for each matching record
    for (const record of matchingRows) {
        const row = target.insertRow();

        cell(row, record.id);

        for (const field of schema[table]) {
            cell(row, display(field, record[field]));
        }

        // Applies the corresponding payment status style
        if (table === 'rents') {
            const paymentStatus = status(record);

            cell(row, paymentStatus).className =
                paymentStatus.toLowerCase();
        }

        const actions = cell(row, '');

        // Edit and Delete are restricted to the admin
        if (admin()) {
            button('Edit', () => {
                edit(record);
            }, actions);

            button('Delete', async () => {
                const confirmed = confirm(
                    'Delete this record? Tenant deletion also removes related rent and tickets.'
                );

                if (confirmed) {
                    await api(
                        table + '/' + record.id,
                        'DELETE'
                    );

                    await load(table);
                }
            }, actions);
        }

        if (table === 'rents') {
            button('Invoice', () => {
                invoice(record);
            }, actions);

            // Reminders are only available for unpaid records
            if (admin() && status(record) !== 'Paid') {
                button('Remind', async () => {
                    await api(
                        'remind/' + record.id,
                        'POST'
                    );

                    $('message').textContent =
                        'Reminder sent.';
                }, actions);
            }
        }
    }
}


// Generates the form for creating or updating records

function edit(record = {}) {
    // A record ID indicates that the form is in editing mode
    editing = record.id || null;

    const form = $('editor');

    form.replaceChildren();
    form.hidden = false;

    let fields;

    if (admin()) {
        fields = schema[table];
    }

    else {
        fields = ['issue'];
    }

    for (const field of fields) {
        const label = document.createElement('label');

        label.textContent = field.replaceAll('_', ' ');

        let input;
        let options = null;

        // Generates dropdown options for related records
        if (field === 'tenant_id') {
            options = tenants.map(tenant => {
                return [tenant.id, tenant.name];
            });
        }

        else if (field === 'room_id') {
            options = rooms.map(room => {
                return [room.id, room.room_no];
            });
        }

        else if (field === 'status') {
            options = [
                ['Open', 'Open'],
                ['In progress', 'In progress'],
                ['Resolved', 'Resolved']
            ];
        }

        if (options) {
            input = document.createElement('select');

            for (const [value, name] of options) {
                const option = document.createElement('option');

                option.value = value;
                option.textContent = name;

                input.append(option);
            }
        }

        else {
            input = document.createElement('input');

            // Determines the appropriate input type
            switch (field) {
                case 'amount':
                case 'paid':
                case 'rate':
                    input.type = 'number';
                    input.min = 0;
                    input.step = '0.01';
                    break;

                case 'billing_month':
                    input.type = 'month';
                    break;

                case 'email':
                    input.type = 'email';
                    break;

                default:
                    input.type = 'text';
                    break;
            }
        }

        input.name = field;
        input.required = field !== 'phone';

        // Populates the form when editing an existing record
        if (record[field] != null) {
            if (field === 'billing_month') {
                input.value = record[field].slice(0, 7);
            }

            else {
                input.value = record[field];
            }
        }

        else if (field === 'paid') {
            input.value = 0;
        }

        label.append(input);
        form.append(label);
    }

    const save = document.createElement('button');

    save.type = 'submit';
    save.textContent = 'Save';

    form.append(save);

    button('Cancel', () => {
        form.hidden = true;
    }, form);
}


// CREATE and UPDATE form submission

$('editor').onsubmit = run(async event => {
    event.preventDefault();

    const data = Object.fromEntries(
        new FormData(event.target)
    );

    // Converts the billing month into MySQL date format
    if (data.billing_month) {
        data.billing_month += '-01';
    }

    // Uses PUT for existing records and POST for new records
    if (editing) {
        await api(
            table + '/' + editing,
            'PUT',
            data
        );
    }

    else {
        await api(
            table,
            'POST',
            data
        );
    }

    await load(table);
});


// Generates a printable rental invoice

function invoice(record) {
    const page = window.open('', '_blank');

    if (!page) {
        throw new Error('Allow popups to print invoices');
    }

    page.document.title = 'Rent invoice ' + record.id;

    const heading = page.document.createElement('h1');

    heading.textContent =
        'Dormitory rent invoice #' + record.id;

    page.document.body.append(heading);

    let tenantName;

    if (admin()) {
        tenantName = display('tenant_id', record.tenant_id);
    }

    else {
        tenantName = user.name;
    }

    const rent = new Rent(record);

    const details = [
        'Tenant: ' + tenantName,
        'Billing month: ' + record.billing_month.slice(0, 7),
        'Amount: ' + money(rent.amount),
        'Paid: ' + money(rent.paid),
        'Balance: ' + money(rent.balance()),
        'Status: ' + rent.paymentStatus()
    ];

    for (const detail of details) {
        const paragraph = page.document.createElement('p');

        paragraph.textContent = detail;

        page.document.body.append(paragraph);
    }

    page.print();
}


// Event handlers

$('search').oninput = render;

// Submits login credentials to the backend
$('loginForm').onsubmit = run(async event => {
    event.preventDefault();

    const data = Object.fromEntries(
        new FormData(event.target)
    );

    const account = await api(
        'login',
        'POST',
        data
    );

    await start(account);
});

$('logout').onclick = run(async () => {
    await api('logout', 'POST');

    location.reload();
});


// Restores the current session when the page is refreshed
api('me')
    .then(start)
    .catch(() => {});
