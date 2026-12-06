// Vercel serverless function: the logic lives in server/routes/sitemap.js.
import { on } from '../../server/http.js';
import { handler } from '../../server/routes/sitemap.js';

export default on(handler);
