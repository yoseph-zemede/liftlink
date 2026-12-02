// Vercel Function entry. The code lives in server/src and is compiled to api/_server by `npm run build:api`.
import handler from './_server/vercel.js';

export default {
  fetch: (request) => handler.fetch(request),
};
