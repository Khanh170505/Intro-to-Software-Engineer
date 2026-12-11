import { readFile, readdir } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { createPool, transaction } from './db.js'
import { prepareLegacyUpgrades, restoreLegacyUpgrades } from './legacy-upgrades.js'

const directory = new URL('../../migrations/', import.meta.url)

export async function migrate(pool) {
  const files = (await readdir(directory)).filter(file => /^\d+_.+\.sql$/.test(file)).sort()
  return transaction(pool, async client => {
    await client.query('SELECT pg_advisory_xact_lock(912241)')
    await client.query('CREATE TABLE IF NOT EXISTS schema_migrations (name text PRIMARY KEY)')
    const { rows } = await client.query('SELECT name FROM schema_migrations')
    const done = new Set(rows.map(row => row.name))
    const legacy = await prepareLegacyUpgrades(client, done)
    const applied = []
    for (const file of files) {
      if (done.has(file)) continue
      await client.query(await readFile(new URL(file, directory), 'utf8'))
      await client.query('INSERT INTO schema_migrations (name) VALUES ($1)', [file])
      applied.push(file)
    }
    if (legacy) await restoreLegacyUpgrades(client)
    return applied
  })
}

if (fileURLToPath(import.meta.url) === process.argv[1]) {
  const pool = createPool()
  try {
    console.log('Migration:', (await migrate(pool)).join(', ') || 'đã cập nhật')
  } finally {
    await pool.end()
  }
}
