// Vercel serverless function: the logic lives in server/routes/admin.js.
import { on } from '../../server/http.js';
import { handler } from '../../server/routes/admin.js';

export default on(handler);
