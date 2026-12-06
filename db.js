
// Imports mysql2, which allows JavaScript to communicate with MySQL.
// The promise version allows us to use async and await.
const mysql = require('mysql2/promise');

// Creates a pool of reusable database connections.
// A connection pool allows the system to process multiple database requests
// without creating a new connection every time.
const db = mysql.createPool({

    // The database is running on the local computer.
    host: process.env.DB_HOST || 'localhost',

    // The default port used by MySQL.
    port: Number(process.env.DB_PORT || 3306),

    // The default username provided by XAMPP.
    user: process.env.DB_USER || 'root',

    // XAMPP normally uses an empty password by default.
    password: process.env.DB_PASSWORD || '',

    // The database containing the dormitory records.
    database: 'dormitory_db',

    // Returns database dates as strings for easier date processing.
    dateStrings: true
});

// Exports the database connection so server.js can use it.
// This separates database configuration from the main system logic.
module.exports = db;
