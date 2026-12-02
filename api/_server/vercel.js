import { buildApp } from "./app.js";
import { bootstrap } from "./db.js";
let ready;
/** Cold-start work, done once per instance: schema, starter data, then the app. A failure is retried next request. */
function init() {
    ready ??= (async () => {
        await bootstrap();
        const app = buildApp();
        await app.ready();
        return app;
    })().catch((e) => {
        ready = undefined;
        throw e;
    });
    return ready;
}
/**
 * Vercel Function entry (Web Standard fetch signature). Requests are handed to Fastify in-process via
 * inject(), so no port is opened and no body-parsing helpers of the platform get in the way.
 */
export default {
    async fetch(request) {
        let app;
        try {
            app = await init();
        }
        catch (e) {
            console.error('Startup failed:', e);
            return Response.json({ error: 'Server is not configured correctly. Check the function logs.' }, { status: 500 });
        }
        const url = new URL(request.url);
        const hasBody = request.method !== 'GET' && request.method !== 'HEAD';
        const res = await app.inject({
            method: request.method,
            url: url.pathname + url.search,
            headers: Object.fromEntries(request.headers),
            payload: hasBody ? Buffer.from(await request.arrayBuffer()) : undefined,
        });
        const headers = new Headers();
        for (const [name, value] of Object.entries(res.headers)) {
            if (value === undefined || name === 'content-length' || name === 'transfer-encoding')
                continue;
            for (const v of Array.isArray(value) ? value : [String(value)])
                headers.append(name, v);
        }
        const noBody = res.statusCode === 204 || res.statusCode === 304;
        return new Response(noBody ? null : res.rawPayload, { status: res.statusCode, headers });
    },
};
