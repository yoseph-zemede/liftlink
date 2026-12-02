import { config } from "./config.js";
/** Best-effort Telegram message. Never throws: a failed notification must not fail a workout save. */
export async function notify(telegramId, text) {
    try {
        const res = await fetch(`https://api.telegram.org/bot${config.botToken}/sendMessage`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ chat_id: telegramId, text }),
        });
        if (!res.ok)
            console.warn('telegram notify failed', res.status);
    }
    catch (e) {
        console.warn('telegram notify error', e.message);
    }
}
