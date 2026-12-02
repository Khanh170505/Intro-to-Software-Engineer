import pg from 'pg'

export function createPool(connectionString = process.env.DATABASE_URL) {
  if (!connectionString) throw new Error('Cần đặt DATABASE_URL trong cấu hình API.')
  const pool = new pg.Pool({ connectionString, connectionTimeoutMillis: 4000 })
  pool.on('error', error => console.error('Kết nối PostgreSQL bị gián đoạn:', error.code ?? error.name))
  return pool
}

export async function transaction(pool, work) {
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    const result = await work(client)
    await client.query('COMMIT')
    return result
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {})
    throw error
  } finally {
    client.release()
  }
}
