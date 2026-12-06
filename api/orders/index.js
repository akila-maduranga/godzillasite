// Vercel serverless function: the logic lives in server/routes/orders.js.
import { on } from '../../server/http.js';
import { handler } from '../../server/routes/orders.js';

export default on(handler);
