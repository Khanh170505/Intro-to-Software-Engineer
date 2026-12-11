import pg from 'pg'
import { currentActor } from '../operations/context.js'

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
    const actor = currentActor()
    if (actor !== null) await client.query("SELECT set_config('campusshare.actor_id',$1,true)", [String(actor)])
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
