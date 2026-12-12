import { getDb } from '../db.js';

export async function listTools(category) {
  const db = getDb();
  const where = category ? 'WHERE category = ?' : '';
  const values = category ? [category] : [];
  const items = db.prepare(`
    SELECT id, name, category, location, condition
    FROM tools
    ${where}
    ORDER BY name ASC, id ASC
  `).all(...values);
  return { items, total: items.length };
}



/* i think we have here a problem that we get a an instance of db in every request,

*/