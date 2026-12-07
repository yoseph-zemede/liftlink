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
    // Where exercise animations and videos are hosted (your own bucket, CDN or static site). Unset means no media is shown.
    mediaBaseUrl: process.env.MEDIA_BASE_URL?.replace(/\/+$/, ''),
    // Days a client must have worked with a coach before they can review them. Set 0 to test reviews straight away.
    reviewMinDays: Number(process.env.REVIEW_MIN_DAYS ?? 7),
    allowDevAuth: process.env.ALLOW_DEV_AUTH === '1' && process.env.NODE_ENV !== 'production',
    adminKey: process.env.ADMIN_KEY ?? '',
    adminSessionSecret: process.env.ADMIN_SESSION_SECRET ?? '',
    trialDays: Number(process.env.TRIAL_DAYS ?? 14),
    chapaPublicKey: process.env.CHAPA_PUBLIC_KEY ?? '',
    chapaSecretKey: process.env.CHAPA_SECRET_KEY ?? '',
    chapaEncryptionKey: process.env.CHAPA_ENCRYPTION_KEY ?? '',
    chapaWebhookSecret: process.env.CHAPA_WEBHOOK_SECRET ?? '',
    verifyEtApiKey: process.env.VERIFY_ET_API_KEY ?? '',
    verifyEtWebhookSecret: process.env.VERIFY_ET_WEBHOOK_SECRET ?? '',
};
