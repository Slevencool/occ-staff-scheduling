const DB = 'occ-staff'
const STORE = 'kv'

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1)
    req.onupgradeneeded = () => req.result.createObjectStore(STORE)
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
}

export async function idbGet<T>(key: string): Promise<T | null> {
  try {
    const db = await open()
    return await new Promise((resolve) => {
      const tx = db.transaction(STORE, 'readonly')
      const req = tx.objectStore(STORE).get(key)
      req.onsuccess = () => resolve((req.result as T) ?? null)
      req.onerror = () => resolve(null)
    })
  } catch {
    return null
  }
}

export async function idbSet(key: string, value: unknown): Promise<void> {
  try {
    const db = await open()
    await new Promise<void>((resolve) => {
      const tx = db.transaction(STORE, 'readwrite')
      tx.objectStore(STORE).put(value, key)
      tx.oncomplete = () => resolve()
      tx.onerror = () => resolve()
    })
  } catch {
    /* private mode */
  }
}

export async function enqueue(item: unknown): Promise<void> {
  const q = (await idbGet<unknown[]>('queue')) || []
  q.push(item)
  await idbSet('queue', q)
}

export async function drain(send: (item: unknown) => Promise<void>): Promise<void> {
  const q = (await idbGet<unknown[]>('queue')) || []
  if (!q.length) return
  const left: unknown[] = []
  for (const item of q) {
    try {
      await send(item)
    } catch {
      left.push(item)
    }
  }
  await idbSet('queue', left)
}
