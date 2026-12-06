// Vercel serverless function: the logic lives in server/routes/config.js.
import { on } from '../../server/http.js';
import { handler } from '../../server/routes/config.js';

export default on(handler);
