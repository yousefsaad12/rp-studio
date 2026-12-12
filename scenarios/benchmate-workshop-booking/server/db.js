import { DatabaseSync } from 'node:sqlite';

let activeDb;

export function createDb(filename = ':memory:') {
  const db = new DatabaseSync(filename);
  db.exec(`
    PRAGMA foreign_keys = ON;
    CREATE TABLE users (
      id INTEGER PRIMARY KEY,
      name TEXT NOT NULL
    );
    CREATE TABLE tools (
      id INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      category TEXT NOT NULL,
      location TEXT NOT NULL,
      condition TEXT NOT NULL
      /* i think here we need to add index to category and name to make the query faster */
    );
    CREATE TABLE reservations (
      id INTEGER PRIMARY KEY,
      tool_id INTEGER NOT NULL REFERENCES tools(id),
      user_id INTEGER NOT NULL REFERENCES users(id),
      start_date TEXT NOT NULL,
      end_date TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'active',
      created_at TEXT NOT NULL
    );

    CREATE INDEX idx_tools_category ON tools(category);
    CREATE INDEX idx_tools_name ON tools(name);
  `);

  const insertUser = db.prepare('INSERT INTO users (id, name) VALUES (?, ?)');
  insertUser.run(1, 'Maya Chen');
  insertUser.run(2, 'Leo Park');

  const insertTool = db.prepare(
    'INSERT INTO tools (id, name, category, location, condition) VALUES (?, ?, ?, ?, ?)',
  );
  [
    [1, 'Bench Drill', 'woodworking', 'Bay A', 'Good'],
    [2, 'Circular Saw', 'woodworking', 'Bay A', 'Good'],
    [3, 'Digital Caliper', 'metalworking', 'Bay B', 'Excellent'],
    [4, 'Jigsaw', 'woodworking', 'Bay A', 'Fair'],
    [5, 'Soldering Station', 'electronics', 'Bay C', 'Excellent'],
  ].forEach((tool) => insertTool.run(...tool));

  db.prepare(`
    INSERT INTO reservations (id, tool_id, user_id, start_date, end_date, status, created_at)
    VALUES (1, 1, 1, '2026-12-15', '2026-12-16', 'active', '2026-12-10T00:00:00.000Z')
  `).run();
  return db;
}

export function setDb(db) {
  activeDb = db;
}

export function getDb() {
  if (!activeDb) throw new Error('Database has not been initialized');
  return activeDb;
}
