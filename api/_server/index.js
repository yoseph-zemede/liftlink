import { existsSync } from 'node:fs';
import { buildApp } from "./app.js";
import { config } from "./config.js";
import { bootstrap, ensureDatabase } from "./db.js";
try {
    await ensureDatabase();
    await bootstrap();
}
catch (e) {
    const err = e;
    if (err.code === 'ECONNREFUSED') {
        console.error('\nCould not reach PostgreSQL at DATABASE_URL. Check the address in DATABASE_URL, and that the database is running.\n');
    }
    else if (err.code === '28P01' || err.code === '28000') {
        console.error('\nPostgreSQL rejected the username or password in DATABASE_URL.\n');
    }
    else {
        console.error('\nDatabase setup failed:', err.message ?? e, '\n');
    }
    process.exit(1);
}
const app = buildApp();
await app.listen({ port: config.port, host: '0.0.0.0' });
console.log(`\nLiftLink is running on http://localhost:${config.port}`);
if (!existsSync(config.webDir))
    console.log('Note: web app not built yet. Run "npm run build" in the project folder, then restart.');
if (config.allowDevAuth)
    console.log('Dev login is ON for direct localhost requests only. Requests through ngrok are always refused.');
console.log('Next: ngrok http ' + config.port + '\n');
