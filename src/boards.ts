/** Screens ("boards"): each has a private link /b/<id>/. Stored in KV. */
export interface Board { id: string; name: string; createdAt: string }

const ALPHABET = 'abcdefghijkmnopqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export function newBoardId(len = 24): string {
  const bytes = crypto.getRandomValues(new Uint8Array(len));
  return Array.from(bytes, (b) => ALPHABET[b % ALPHABET.length]).join('');
}

export async function listBoards(kv: KVNamespace | undefined): Promise<Board[]> {
  if (!kv) return [];
  return ((await kv.get('boards', 'json')) as Board[] | null) || [];
}

export async function saveBoards(kv: KVNamespace, boards: Board[]): Promise<void> {
  await kv.put('boards', JSON.stringify(boards));
}

export async function findBoard(kv: KVNamespace | undefined, id: string): Promise<Board | null> {
  if (!/^[A-Za-z0-9]{16,64}$/.test(id)) return null;
  return (await listBoards(kv)).find((b) => b.id === id) || null;
}

/** Remember when a screen last checked in, writing at most every 10 minutes to stay within KV's free writes. */
export async function touchSeen(kv: KVNamespace, id: string): Promise<void> {
  const key = `seen:${id}`;
  const last = Number(await kv.get(key)) || 0;
  if (Date.now() - last > 10 * 60_000) await kv.put(key, String(Date.now()));
}
