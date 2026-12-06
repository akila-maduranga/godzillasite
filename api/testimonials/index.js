// Vercel serverless function: the logic lives in server/routes/crud.js.
import { on } from '../../server/http.js';
import { crudRoute } from '../../server/routes/crud.js';

export default on(crudRoute('testimonials'));
