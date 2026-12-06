
// Imports the packages needed by the backend.
const express = require('express');
const session = require('express-session');
const crypto = require('crypto');
const path = require('path');
const nodemailer = require('nodemailer');
const db = require('./db');

// Creates the Express server and its router.
// The router handles requests sent to different API endpoints.
const app = express();
const router = express.Router();

// Converts incoming JSON data into JavaScript objects.
// This allows us to access submitted information using req.body.
app.use(express.json());

// Creates a session to remember the currently logged-in user.
// Without a session, the server would not remember the user's identity
// after each request.
app.use(session({
    secret: process.env.SESSION_SECRET || crypto.randomBytes(32).toString('hex'),
    resave: false,
    saveUninitialized: false,
    cookie: {
        httpOnly: true,
        sameSite: 'strict'
    }
}));

// Allows Express to serve the HTML, CSS, and JavaScript files
// located inside the public folder.
app.use(express.static(path.join(__dirname, 'public')));


// ========================================
// REUSABLE FUNCTIONS
// ========================================

// Executes an SQL statement using the database connection.
// The sql parameter contains the SQL command.
// The values parameter contains the actual values for the question marks.
//
// Using placeholders separates user input from the SQL command,
// which helps prevent SQL injection.
//
// Async and await allow the function to wait for the database result
// without blocking the entire server.
async function query(sql, values = []) {
    const [result] = await db.execute(sql, values);

    return result;
}


// Receives another function as its parameter.
// It handles errors that occur during asynchronous operations
// and passes them to the server's error handler.
function route(fn) {
    return function(req, res, next) {
        Promise.resolve(fn(req, res)).catch(next);
    };
}


// Checks the role stored inside the user's session.
// Returns true if the user is an admin, otherwise returns false.
//
// This Boolean result is used to determine which operations
// the current user is allowed to perform.
function admin(req) {
    return req.session.user.role === 'admin';
}


// ========================================
// MONTHLY BILLING
// ========================================

// Generates rental records for the current month.
// This removes the need to manually create a monthly bill
// for every registered tenant.
async function bill() {

    // Gets the current date using Philippine time (UTC+8).
    // Extracts the year and month, then adds the first day of the month.
    const month = new Date(Date.now() + 8 * 3600000)
        .toISOString()
        .slice(0, 7) + '-01';

    // SELECT retrieves each tenant and their assigned room rate.
    // JOIN connects the tenants table to the rooms table.
    // INSERT creates a rental record using the retrieved information.
    //
    // INSERT IGNORE works with the unique database constraint
    // to prevent duplicate invoices for the same tenant and month.
    const sql = `
        INSERT IGNORE INTO rents
        (tenant_id, billing_month, amount, paid)
        SELECT t.id, ?, r.rate, 0
        FROM tenants t
        JOIN rooms r ON r.id = t.room_id
    `;

    // Passes the current month into the SQL placeholder.
    await query(sql, [month]);
}


// ========================================
// LOGIN AND AUTHENTICATION
// ========================================

// POST is used because the user is submitting login information
// from the frontend to the backend.
router.post('/login', route(async (req, res) => {

    // Retrieves the email and password from the submitted form.
    const { email, password } = req.body;

    // This variable temporarily stores the authenticated user.
    // It is local because it is only needed inside this function.
    let user;

    // Checks whether the submitted credentials belong to the admin.
    // The AND operator requires both conditions to be true.
    if (
        email === 'admin@dorm.test' &&
        password === (process.env.ADMIN_PASSWORD || 'Admin123!')
    ) {

        // Creates an object containing the admin's information.
        user = {
            role: 'admin',
            name: 'Landlord'
        };
    }

    // If the user is not an admin, checks the tenant password.
    // All tenants currently use a shared demonstration password.
    else if (
        password === (process.env.TENANT_PASSWORD || 'Tenant123!')
    ) {

        // Searches the tenants table for the submitted email address.
        const sql = 'SELECT id, name FROM tenants WHERE email = ?';

        // Retrieves the first matching tenant from the query result.
        const [tenant] = await query(sql, [String(email || '')]);

        // If the tenant exists, creates an authenticated tenant object.
        if (tenant) {
            user = {
                ...tenant,
                role: 'tenant'
            };
        }
    }

    // If no user was found, the login credentials are invalid.
    // Return stops the function from continuing.
    // Status code 401 means the request is not authenticated.
    if (!user) {
        return res.status(401).json({
            error: 'Invalid email or password'
        });
    }

    // Creates a new session after successful authentication.
    // Regenerating the session helps protect against session fixation.
    req.session.regenerate(error => {

        // Checks whether creating the session failed.
        if (error) {
            return res.status(500).json({
                error: 'Login failed'
            });
        }

        // Stores the authenticated user's information in the session.
        req.session.user = user;

        // Sends the user object back to the frontend.
        res.json(user);
    });
}));


// This middleware runs before the protected API endpoints.
// It prevents unauthenticated users from accessing system records.
router.use('/', (req, res, next) => {

    // Checks whether an authenticated user exists in the session.
    if (!req.session.user) {
        return res.status(401).json({
            error: 'Please log in'
        });
    }

    // Allows the request to continue to the next route.
    next();
});


// Returns the currently logged-in user's information.
// The frontend uses this when the browser is refreshed.
router.get('/me', (req, res) => {
    res.json(req.session.user);
});


// Removes the user's session when the logout button is clicked.
// After this operation, protected routes require another login.
router.post('/logout', (req, res) => {

    req.session.destroy(() => {
        res.json({
            ok: true
        });
    });
});


// ========================================
// GENERATE MONTHLY INVOICES
// ========================================

// Receives a request to generate monthly rental records.
router.post('/bill', route(async (req, res) => {

    // The NOT operator reverses the Boolean result of admin().
    // If the user is not an admin, access is denied.
    // Status code 403 means the user does not have permission.
    if (!admin(req)) {
        return res.sendStatus(403);
    }

    // Calls the reusable monthly billing function.
    await bill();

    // Sends a successful response to the frontend.
    res.json({
        ok: true
    });
}));


// ========================================
// EMAIL PAYMENT REMINDERS
// ========================================

// The id in the URL identifies the rental record
// that needs a payment reminder.
router.post('/remind/:id', route(async (req, res) => {

    // Only the landlord is allowed to send reminders.
    if (!admin(req)) {
        return res.sendStatus(403);
    }

    // Retrieves the tenant's email, name, and remaining balance.
    // The balance is calculated by subtracting the amount paid
    // from the total rental amount.
    const sql = `
        SELECT
            t.email,
            t.name,
            r.amount - r.paid AS balance,
            r.billing_month
        FROM rents r
        JOIN tenants t ON t.id = r.tenant_id
        WHERE r.id = ?
    `;

    // req.params.id retrieves the ID provided in the URL.
    const [rent] = await query(sql, [req.params.id]);

    // Prevents sending reminders to nonexistent or fully paid records.
    // The OR operator requires at least one condition to be true.
    if (!rent || Number(rent.balance) <= 0) {
        return res.status(400).json({
            error: 'No outstanding balance'
        });
    }

    // Checks whether the email service has been configured.
    // The credentials must be provided before sending actual emails.
    if (!process.env.SMTP_HOST || !process.env.SMTP_FROM) {
        return res.status(400).json({
            error: 'Configure SMTP first (see README).'
        });
    }

    // Creates the email connection using Nodemailer.
    // Environment variables keep email credentials separate
    // from the main source code.
    const transport = nodemailer.createTransport({
        host: process.env.SMTP_HOST,
        port: Number(process.env.SMTP_PORT || 587),
        secure: process.env.SMTP_PORT === '465',

        auth: process.env.SMTP_USER ? {
            user: process.env.SMTP_USER,
            pass: process.env.SMTP_PASS
        } : undefined
    });

    // Sends an email containing the tenant's outstanding balance.
    // Template literals insert variable values into a string.
    await transport.sendMail({
        from: process.env.SMTP_FROM,
        to: rent.email,
        subject: 'Rent payment reminder',

        text: `Hello ${rent.name}, your remaining rent for ${rent.billing_month.slice(0, 7)} is PHP ${rent.balance}.`
    });

    res.json({
        ok: true
    });
}));


// ========================================
// DATABASE TABLE CONFIGURATION
// ========================================

// This object contains the allowed database tables.
// Each property contains an array of column names.
//
// Instead of creating separate CRUD functions for every table,
// the system uses this configuration to reuse the same CRUD logic.
//
// It also acts as an allowlist so users cannot request
// arbitrary database tables.
const fields = {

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


// ========================================
// READ - RETRIEVE DATABASE RECORDS
// ========================================

// GET is the HTTP method used to retrieve information.
// The table parameter determines which database table to access.
//
// Example: /api/tenants retrieves tenant records.
// Example: /api/rooms retrieves room records.
router.get('/:table', route(async (req, res) => {

    // Retrieves the requested table name from the URL.
    const table = req.params.table;

    // Retrieves the current user from the session.
    const user = req.session.user;

    // Checks whether the requested table exists in the allowlist.
    // Status code 404 means the requested resource was not found.
    if (!Object.hasOwn(fields, table)) {
        return res.sendStatus(404);
    }

    // Tenants can only access rental records, maintenance tickets,
    // and boarding house rules.
    if (
        !admin(req) &&
        !['rents', 'tickets', 'rules'].includes(table)
    ) {
        return res.sendStatus(403);
    }

    // Generates missing monthly invoices when rental records
    // are requested.
    if (table === 'rents') {
        await bill();
    }

    // SELECT retrieves records from the requested table.
    // The table name is safe to insert because it was validated above.
    let sql = `SELECT * FROM ${table}`;

    // Stores the values that will be passed into SQL placeholders.
    let params = [];

    // Restricts tenants to viewing their own payments and tickets.
    // This prevents one tenant from accessing another tenant's records.
    if (
        !admin(req) &&
        ['rents', 'tickets'].includes(table)
    ) {
        sql += ' WHERE tenant_id = ?';

        params.push(user.id);
    }

    // Sorts records by ID in descending order.
    // Records with higher IDs appear first.
    sql += ' ORDER BY id DESC';

    // Executes the SELECT statement.
    const records = await query(sql, params);

    // Returns the retrieved records as JSON.
    res.json(records);
}));


// ========================================
// INPUT VALIDATION
// ========================================

// Validates and converts submitted information before saving it.
// The table parameter identifies which columns are expected.
// The body parameter contains the information from the frontend.
function values(table, body) {

    // map() visits every field and returns a new array
    // containing the validated values in the correct order.
    return fields[table].map(field => {

        // Retrieves the submitted value for the current field.
        let value = body[field];

        // Rental rates and payments must be valid numbers.
        if (['rate', 'amount', 'paid'].includes(field)) {

            // Form values are normally strings.
            // Number() explicitly converts them into numeric values.
            value = Number(value);

            // Rejects invalid numbers and negative amounts.
            // Zero is allowed because a tenant may not have paid yet.
            if (!Number.isFinite(value) || value < 0) {
                throw new Error('Invalid amount');
            }
        }

        // Foreign key fields must contain positive integer IDs.
        else if (field.endsWith('_id')) {

            value = Number(value);

            if (!Number.isInteger(value) || value < 1) {
                throw new Error('Invalid ID');
            }
        }

        // All other fields are processed as strings.
        else {

            // Converts the value into a string and removes extra spaces.
            // Null or undefined values are replaced with an empty string.
            value = String(value ?? '').trim();

            // All text fields except phone number are required.
            if (!value && field !== 'phone') {
                throw new Error('Required field: ' + field);
            }
        }

        // Returns the validated value to the new array.
        return value;
    });
}


// ========================================
// CREATE - ADD A NEW RECORD
// ========================================

// POST receives new information from the frontend.
// It uses INSERT INTO to permanently save a new database record.
router.post('/:table', route(async (req, res) => {

    const table = req.params.table;

    // Prevents access to tables outside the allowed configuration.
    if (!Object.hasOwn(fields, table)) {
        return res.sendStatus(404);
    }

    // Checks the user's permission before inserting records.
    if (!admin(req)) {

        // Tenants can only create maintenance requests.
        if (table !== 'tickets') {
            return res.sendStatus(403);
        }

        // Automatically assigns the ticket to the logged-in tenant.
        // This prevents tenants from submitting tickets under
        // another person's ID.
        req.body = {
            tenant_id: req.session.user.id,
            issue: req.body.issue,
            status: 'Open'
        };
    }

    // Calls the validation function before saving information.
    const data = values(table, req.body);

    // Performs additional validation for rental records.
    if (table === 'rents') {

        // data[2] contains the total rental amount.
        // data[3] contains the amount paid.
        // The regular expression checks the billing date format.
        //
        // Rejects payments larger than the rental amount
        // and dates that do not follow YYYY-MM-01.
        if (
            data[3] > data[2] ||
            !/^\d{4}-\d{2}-01$/.test(data[1])
        ) {
            throw new Error('Invalid rent or billing month');
        }
    }

    // Converts the column name array into a comma-separated string.
    const columns = fields[table].join(', ');

    // Creates one SQL placeholder for every submitted value.
    const placeholders = data.map(() => '?').join(', ');

    // Constructs the INSERT statement using the allowed columns.
    const sql = `
        INSERT INTO ${table} (${columns})
        VALUES (${placeholders})
    `;

    // Executes the SQL command with the validated information.
    await query(sql, data);

    // Informs the frontend that the record was successfully created.
    res.json({
        ok: true
    });
}));


// ========================================
// UPDATE - MODIFY AN EXISTING RECORD
// ========================================

// PUT is used to update information that already exists.
// The ID determines which specific record will be modified.
//
// Example: /api/tenants/1 updates tenant number 1.
router.put('/:table/:id', route(async (req, res) => {

    const table = req.params.table;
    const id = req.params.id;

    // Validates the requested database table.
    if (!Object.hasOwn(fields, table)) {
        return res.sendStatus(404);
    }

    // Only the landlord can update existing records.
    if (!admin(req)) {
        return res.sendStatus(403);
    }

    // Validates the updated information before saving.
    const data = values(table, req.body);

    // Prevents invalid rental payments and billing dates.
    if (table === 'rents') {

        if (
            data[3] > data[2] ||
            !/^\d{4}-\d{2}-01$/.test(data[1])
        ) {
            throw new Error('Invalid rent or billing month');
        }
    }

    // map() adds an SQL placeholder to every column name.
    //
    // For example:
    // name = ?, email = ?, phone = ?, room_id = ?
    const columns = fields[table]
        .map(field => field + ' = ?')
        .join(', ');

    // UPDATE modifies the selected record.
    // WHERE ensures that only the record with the given ID is updated.
    // Without WHERE, every record in the table could be modified.
    const sql = `
        UPDATE ${table}
        SET ${columns}
        WHERE id = ?
    `;

    // The spread operator copies the validated values
    // into a new array and places the record ID at the end.
    await query(sql, [...data, id]);

    res.json({
        ok: true
    });
}));


// ========================================
// DELETE - REMOVE AN EXISTING RECORD
// ========================================

// DELETE removes a specific record from the database.
// The table and ID are provided through the URL.
router.delete('/:table/:id', route(async (req, res) => {

    const table = req.params.table;
    const id = req.params.id;

    // Validates the requested table.
    if (!Object.hasOwn(fields, table)) {
        return res.sendStatus(404);
    }

    // Prevents tenants from deleting system records.
    if (!admin(req)) {
        return res.sendStatus(403);
    }

    // DELETE FROM removes the selected record.
    // WHERE identifies the record using its primary key.
    const sql = `
        DELETE FROM ${table}
        WHERE id = ?
    `;

    await query(sql, [id]);

    // Sends confirmation after executing the DELETE statement.
    res.json({
        ok: true
    });
}));


// ========================================
// ERROR HANDLING
// ========================================

// Adds the /api prefix to all routes created by the router.
// For example, the login route becomes /api/login.
app.use('/api', router);


// Handles requests sent to API endpoints that do not exist.
app.use('/api', (req, res) => {

    res.status(404).json({
        error: 'API endpoint not found'
    });
});


// Receives errors from the other backend functions.
// This prevents many request errors from crashing the application
// and provides more understandable messages to the frontend.
app.use((error, req, res, next) => {

    let message = error.message;

    // Checks whether another record depends on the selected record.
    if (error.code === 'ER_ROW_IS_REFERENCED_2') {

        message = 'Record is still in use.';

    }

    // Checks whether a unique value already exists in the database.
    else if (error.code === 'ER_DUP_ENTRY') {

        message = 'Record already exists.';

    }

    // Handles other database or service errors.
    else if (error.code) {

        message = 'Database or service error: ' + error.code;
    }

    // Sends the error message back to the frontend.
    res.status(400).json({
        error: message
    });
});


// ========================================
// START THE SERVER
// ========================================

// Starts the Express server on port 3000.
// The callback function runs when the server starts listening.
app.listen(3000, () => {

    console.log('Open http://localhost:3000');

});
