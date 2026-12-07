let ready;
/**
 * Turns a startup failure into a message that tells the person what to fix, without leaking secrets
 * (connection strings, passwords). Everything else goes to the function logs only.
 */
export function describeStartupError(e) {
    const err = e;
    const msg = err.message ?? String(e);
    if (msg.startsWith('Missing environment variable')) {
        return `${msg}. Add it in Vercel (Settings, Environment Variables) and redeploy.`;
    }
    if (err.code === 'ERR_MODULE_NOT_FOUND' || err.code === 'ERR_PACKAGE_PATH_NOT_EXPORTED') {
        return `A server file or package could not be loaded: ${msg.split('\n')[0]}`;
    }
    if (err.code === 'ENOTFOUND')
        return 'The database host in DATABASE_URL could not be found.';
    if (err.code === 'ECONNREFUSED' || err.code === 'ETIMEDOUT')
        return 'Could not connect to the database. Check DATABASE_URL.';
    if (err.code === '28P01' || err.code === '28000')
        return 'The database rejected the username or password in DATABASE_URL.';
    if (err.code === '3D000')
        return 'The database named in DATABASE_URL does not exist.';
    if (/ssl|tls/i.test(msg))
        return 'The database requires a secure connection. Make sure DATABASE_URL ends with ?sslmode=require.';
    return `Startup failed${err.code ? ` (code ${err.code})` : ''}. See the function logs in Vercel for details.`;
}
/** Cold-start work, done once per instance: schema, starter data, then the app. A failure is retried next request. */
function init() {
    ready ??= (async () => {
        // Loaded here, not at the top of the file, so a missing setting or package is reported instead of crashing the function.
        const { bootstrap } = await import("./db.js");
        const { buildApp } = await import("./app.js");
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
            return Response.json({ error: describeStartupError(e) }, { status: 500 });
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
        const payload = noBody ? null : Uint8Array.from(res.rawPayload);
        return new Response(payload, { status: res.statusCode, headers });
    },
};
