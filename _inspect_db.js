const Database = require('better-sqlite3');
const db = new Database('server/data/freeapi.db');
const cols = db.prepare('PRAGMA table_info(api_keys)').all();
console.log(JSON.stringify(cols, null, 2));