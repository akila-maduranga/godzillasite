// Vercel serverless function: the logic lives in server/routes/ssr.js.
import { on } from '../../server/http.js';
import { handler } from '../../server/routes/ssr.js';

export default on(handler);
