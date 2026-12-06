// Vercel serverless function: the logic lives in server/routes/stats.js.
import { on } from '../../server/http.js';
import { handler } from '../../server/routes/stats.js';

export default on(handler);
