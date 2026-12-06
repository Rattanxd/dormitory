
const express = require('express');
const session = require('express-session');
const crypto = require('crypto');
const path = require('path');
const nodemailer = require('nodemailer');
const db = require('./db');

const app = express();
const router = express.Router();

app.use(express.json());

// Session configuration for user authentication
app.use(session({
    secret: process.env.SESSION_SECRET || crypto.randomBytes(32).toString('hex'),
    resave: false,
    saveUninitialized: false,
    cookie: {
        httpOnly: true,
        sameSite: 'strict'
    }
}));

app.use(express.static(path.join(__dirname, 'public')));


// Helper functions

// Executes parameterized SQL queries
async function query(sql, values = []) {
    const [result] = await db.execute(sql, values);
    return result;
}

// Handles errors from asynchronous routes
function route(fn) {
    return function(req, res, next) {
        Promise.resolve(fn(req, res)).catch(next);
    };
}

function admin(req) {
    return req.session.user.role === 'admin';
}


// Monthly billing

async function bill() {
    // Gets the current billing month in Philippine time
    const month = new Date(Date.now() + 8 * 3600000)
        .toISOString()
        .slice(0, 7) + '-01';

    // Generates monthly rent records without duplicates
    const sql = `
        INSERT IGNORE INTO rents
        (tenant_id, billing_month, amount, paid)
        SELECT t.id, ?, r.rate, 0
        FROM tenants t
        JOIN rooms r ON r.id = t.room_id
    `;

    await query(sql, [month]);
}


// Authentication

router.post('/login', route(async (req, res) => {
    const { email, password } = req.body;

    let user;

    // Validates admin credentials
    if (
        email === 'admin@dorm.test' &&
        password === (process.env.ADMIN_PASSWORD || 'Admin123!')
    ) {
        user = {
            role: 'admin',
            name: 'Landlord'
        };
    }

    // Checks if the tenant is registered in the database
    else if (
        password === (process.env.TENANT_PASSWORD || 'Tenant123!')
    ) {
        const sql = 'SELECT id, name FROM tenants WHERE email = ?';

        const [tenant] = await query(sql, [String(email || '')]);

        if (tenant) {
            user = {
                ...tenant,
                role: 'tenant'
            };
        }
    }

    if (!user) {
        return res.status(401).json({
            error: 'Invalid email or password'
        });
    }

    // Creates a new session after successful login
    req.session.regenerate(error => {
        if (error) {
            return res.status(500).json({
                error: 'Login failed'
            });
        }

        req.session.user = user;

        res.json(user);
    });
}));


// Restricts API access to authenticated users
router.use('/', (req, res, next) => {
    if (!req.session.user) {
        return res.status(401).json({
            error: 'Please log in'
        });
    }

    next();
});


// Retrieves the current user session
router.get('/me', (req, res) => {
    res.json(req.session.user);
});

router.post('/logout', (req, res) => {
    req.session.destroy(() => {
        res.json({
            ok: true
        });
    });
});


// Invoice generation

router.post('/bill', route(async (req, res) => {
    if (!admin(req)) {
        return res.sendStatus(403);
    }

    await bill();

    res.json({
        ok: true
    });
}));


// Email payment reminders

router.post('/remind/:id', route(async (req, res) => {
    if (!admin(req)) {
        return res.sendStatus(403);
    }

    // Retrieves tenant details and remaining balance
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

    const [rent] = await query(sql, [req.params.id]);

    if (!rent || Number(rent.balance) <= 0) {
        return res.status(400).json({
            error: 'No outstanding balance'
        });
    }

    // Checks if SMTP is configured before sending emails
    if (!process.env.SMTP_HOST || !process.env.SMTP_FROM) {
        return res.status(400).json({
            error: 'Configure SMTP first (see README).'
        });
    }

    const transport = nodemailer.createTransport({
        host: process.env.SMTP_HOST,
        port: Number(process.env.SMTP_PORT || 587),
        secure: process.env.SMTP_PORT === '465',

        auth: process.env.SMTP_USER ? {
            user: process.env.SMTP_USER,
            pass: process.env.SMTP_PASS
        } : undefined
    });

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


// Allowed tables and columns for CRUD operations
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


// READ - Retrieves records from the selected table

router.get('/:table', route(async (req, res) => {
    const table = req.params.table;
    const user = req.session.user;

    if (!Object.hasOwn(fields, table)) {
        return res.sendStatus(404);
    }

    if (
        !admin(req) &&
        !['rents', 'tickets', 'rules'].includes(table)
    ) {
        return res.sendStatus(403);
    }

    if (table === 'rents') {
        await bill();
    }

    let sql = `SELECT * FROM ${table}`;
    let params = [];

    // Tenants can only view their own rent and maintenance records
    if (
        !admin(req) &&
        ['rents', 'tickets'].includes(table)
    ) {
        sql += ' WHERE tenant_id = ?';
        params.push(user.id);
    }

    sql += ' ORDER BY id DESC';

    const records = await query(sql, params);

    res.json(records);
}));


// Validates and converts input before database operations
function values(table, body) {
    return fields[table].map(field => {
        let value = body[field];

        // Validates monetary values
        if (['rate', 'amount', 'paid'].includes(field)) {
            value = Number(value);

            if (!Number.isFinite(value) || value < 0) {
                throw new Error('Invalid amount');
            }
        }

        // Validates foreign key IDs
        else if (field.endsWith('_id')) {
            value = Number(value);

            if (!Number.isInteger(value) || value < 1) {
                throw new Error('Invalid ID');
            }
        }

        else {
            value = String(value ?? '').trim();

            if (!value && field !== 'phone') {
                throw new Error('Required field: ' + field);
            }
        }

        return value;
    });
}


// CREATE - Inserts a new record

router.post('/:table', route(async (req, res) => {
    const table = req.params.table;

    if (!Object.hasOwn(fields, table)) {
        return res.sendStatus(404);
    }

    // Tenants are only allowed to create their own maintenance tickets
    if (!admin(req)) {
        if (table !== 'tickets') {
            return res.sendStatus(403);
        }

        req.body = {
            tenant_id: req.session.user.id,
            issue: req.body.issue,
            status: 'Open'
        };
    }

    const data = values(table, req.body);

    // Prevents overpayment and incorrect billing date formats
    if (table === 'rents') {
        if (
            data[3] > data[2] ||
            !/^\d{4}-\d{2}-01$/.test(data[1])
        ) {
            throw new Error('Invalid rent or billing month');
        }
    }

    // Generates SQL columns and placeholders based on the table
    const columns = fields[table].join(', ');
    const placeholders = data.map(() => '?').join(', ');

    const sql = `
        INSERT INTO ${table} (${columns})
        VALUES (${placeholders})
    `;

    await query(sql, data);

    res.json({
        ok: true
    });
}));


// UPDATE - Modifies an existing record using its ID

router.put('/:table/:id', route(async (req, res) => {
    const table = req.params.table;
    const id = req.params.id;

    if (!Object.hasOwn(fields, table)) {
        return res.sendStatus(404);
    }

    if (!admin(req)) {
        return res.sendStatus(403);
    }

    const data = values(table, req.body);

    if (table === 'rents') {
        if (
            data[3] > data[2] ||
            !/^\d{4}-\d{2}-01$/.test(data[1])
        ) {
            throw new Error('Invalid rent or billing month');
        }
    }

    const columns = fields[table]
        .map(field => field + ' = ?')
        .join(', ');

    const sql = `
        UPDATE ${table}
        SET ${columns}
        WHERE id = ?
    `;

    await query(sql, [...data, id]);

    res.json({
        ok: true
    });
}));


// DELETE - Removes a record using its primary key

router.delete('/:table/:id', route(async (req, res) => {
    const table = req.params.table;
    const id = req.params.id;

    if (!Object.hasOwn(fields, table)) {
        return res.sendStatus(404);
    }

    if (!admin(req)) {
        return res.sendStatus(403);
    }

    const sql = `
        DELETE FROM ${table}
        WHERE id = ?
    `;

    await query(sql, [id]);

    res.json({
        ok: true
    });
}));


// API configuration

app.use('/api', router);

app.use('/api', (req, res) => {
    res.status(404).json({
        error: 'API endpoint not found'
    });
});


// Handles database and server errors
app.use((error, req, res, next) => {
    let message = error.message;

    if (error.code === 'ER_ROW_IS_REFERENCED_2') {
        message = 'Record is still in use.';
    }

    else if (error.code === 'ER_DUP_ENTRY') {
        message = 'Record already exists.';
    }

    else if (error.code) {
        message = 'Database or service error: ' + error.code;
    }

    res.status(400).json({
        error: message
    });
});


// Starts the server
app.listen(3000, () => {
    console.log('Open http://localhost:3000');
});
