// database.js (No changes needed, the schema is flexible enough)
const { Pool } = require('pg');
require('dotenv').config({ override: true });

const logger = require('./logger');

const pool = new Pool({
  user: process.env.PG_USER,
  host: process.env.PG_HOST,
  database: process.env.PG_DATABASE,
  password: process.env.PG_PASSWORD,
  port: process.env.PG_PORT,
});

async function setupDatabase() {
  const client = await pool.connect();
  try {
    await client.query('CREATE EXTENSION IF NOT EXISTS vector;');

    await client.query(`
        CREATE TABLE IF NOT EXISTS documents (
          id BIGSERIAL PRIMARY KEY,
          url TEXT,
          content TEXT NOT NULL,
          embedding VECTOR(768),
          metadata JSONB,
          tsv tsvector,
          chunk_type TEXT,
          parent_id BIGINT REFERENCES documents(id) ON DELETE CASCADE
        );
      `);

    await client.query(`
        CREATE INDEX IF NOT EXISTS tsv_idx ON documents USING GIN (tsv);
      `);

    console.log('Database setup complete with pgvector, FTS, and parent-document support.');
  } finally {
    client.release();
  }
}

module.exports = { pool, setupDatabase };