import { fileURLToPath } from 'node:url';
const required = (name) => {
    const v = process.env[name];
    if (!v)
        throw new Error(`Missing environment variable ${name}`);
    return v;
};
export const config = {
    port: Number(process.env.PORT ?? 3000),
    databaseUrl: required('DATABASE_URL'),
    botToken: required('BOT_TOKEN'),
    botUsername: process.env.BOT_USERNAME ?? 'your_bot',
    miniAppShortName: process.env.MINIAPP_SHORT_NAME ?? 'app',
    // Local development only: lets a browser without Telegram call the API with `x-dev-user: <telegram id>`.
    // Built web app served by this same server, so one ngrok tunnel covers everything.
    webDir: process.env.WEB_DIR ?? fileURLToPath(new URL('../../web/dist', import.meta.url)),
    allowDevAuth: process.env.ALLOW_DEV_AUTH === '1' && process.env.NODE_ENV !== 'production',
};
