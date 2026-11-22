import { client } from './account';
import type { Comment, Reaction } from './types';

type Emoji = Reaction['emoji'];
export type SocialData = { comments: Comment[]; reactions: Reaction[] };

export const reactionChoices = [
  { emoji: 'heart', symbol: '❤️', label: 'Love it' },
  { emoji: 'love', symbol: '🔥', label: 'Want it badly' },
  { emoji: 'meh', symbol: '😐', label: 'Not sure' },
  { emoji: 'no', symbol: '👎', label: 'Skip it' },
] as const;

const pageSize = 500;
export const commentLimit = 500;

async function readPages<Row>(table: 'comments' | 'reactions', keys: string[]): Promise<Row[]> {
  const rows: Row[] = [];
  for (let offset = 0; ; offset += pageSize) {
    let query = client().from(table).select('*').order('created_at');
    for (const key of keys) query = query.order(key);
    const { data, error } = await query.range(offset, offset + pageSize - 1);
    if (error) throw error;
    rows.push(...data as Row[]);
    if (data.length < pageSize) return rows;
  }
}

export async function loadSocial(): Promise<SocialData> {
  const [comments, reactions] = await Promise.all([
    readPages<Comment>('comments', ['id']),
    readPages<Reaction>('reactions', ['item_id', 'user_id', 'emoji']),
  ]);
  return { comments, reactions };
}

export function commentLength(body: string) {
  return Array.from(body.trim()).length;
}

export async function addComment(itemId: string, authorId: string, body: string): Promise<Comment> {
  const trimmed = body.trim();
  if (!trimmed) throw new Error('Say something first.');
  if (commentLength(trimmed) > commentLimit) throw new Error('Keep it under 500 characters.');
  const { data, error } = await client().from('comments').insert({
    item_id: itemId, author_id: authorId, body: trimmed,
  }).select().single();
  if (error) throw error;
  return data as Comment;
}

export async function deleteComment(id: string) {
  const { error } = await client().from('comments').delete().eq('id', id).select('id').single();
  if (error) throw error;
}

function compareCreated(a: string, b: string) {
  // Date.parse truncates Postgres timestamps to milliseconds.
  const fraction = (date: string) => Number(`0.${date.match(/\.(\d+)/)?.[1] ?? '0'}`);
  return Date.parse(a) - Date.parse(b) || fraction(a) - fraction(b);
}

export function sortComments(comments: Comment[]) {
  return [...comments].sort((a, b) => compareCreated(a.created_at, b.created_at) || a.id.localeCompare(b.id));
}

export function latestFromOthers(comments: readonly Comment[], itemId: string, myId: string) {
  let latest: Comment | undefined;
  for (const note of comments) {
    if (note.item_id !== itemId || note.author_id === myId) continue;
    const order = latest ? compareCreated(note.created_at, latest.created_at) : 1;
    if (!latest || order > 0 || (order === 0 && note.id > latest.id)) latest = note;
  }
  return latest;
}

export function reactionSummary(reactions: readonly Reaction[], itemId: string, myId: string) {
  const latest = new Map<string, Reaction>();
  for (const reaction of reactions) {
    if (reaction.item_id !== itemId) continue;
    const previous = latest.get(reaction.user_id);
    const order = previous ? compareCreated(reaction.created_at, previous.created_at) : 1;
    if (!previous || order > 0 || (order === 0 && reaction.emoji > previous.emoji)) latest.set(reaction.user_id, reaction);
  }
  const mine = latest.get(myId)?.emoji;
  const counts: Record<Emoji, number> = { heart: 0, love: 0, meh: 0, no: 0 };
  for (const reaction of latest.values()) counts[reaction.emoji]++;
  return reactionChoices.map(choice => ({ ...choice, count: counts[choice.emoji], pressed: mine === choice.emoji }));
}

type ReactionResult = { reactions: Reaction[]; warning?: string };

export async function setReaction(
  itemId: string, userId: string, emoji: Emoji | null, current: readonly Reaction[],
): Promise<ReactionResult> {
  const table = () => client().from('reactions');
  const removeMine = () => table().delete().eq('item_id', itemId).eq('user_id', userId);
  async function write(): Promise<ReactionResult> {
    if (emoji === null) {
      const { error } = await removeMine();
      if (error) throw error;
      return { reactions: [] };
    }

    const inserted = await table().insert({ item_id: itemId, user_id: userId, emoji }).select().single();
    if (inserted.error && inserted.error.code !== '23505') throw inserted.error;
    const result = inserted.error
      ? await table().select('*').eq('item_id', itemId).eq('user_id', userId).eq('emoji', emoji).single()
      : inserted;
    if (result.error) throw result.error;
    const selected = result.data as Reaction;

    try {
      const { error } = await removeMine().neq('emoji', emoji);
      if (error) throw error;
    } catch {
      // The selected row exists. If the next read fails, keep the known rows and its server timestamp.
      let remaining = current.filter(row => row.item_id === itemId && row.user_id === userId && row.emoji !== emoji);
      remaining.push(selected);
      try {
        const actual = await table().select('*').eq('item_id', itemId).eq('user_id', userId);
        if (!actual.error) remaining = actual.data as Reaction[];
      } catch {
        // Use the known rows until the next successful read.
      }
      return { reactions: remaining, warning: 'Could not clear your earlier reactions. Tap a reaction to retry.' };
    }
    return { reactions: [selected] };
  }

  if (typeof navigator !== 'undefined' && navigator.locks) {
    return navigator.locks.request(`our-little-list:reaction:${itemId}:${userId}`, write);
  }
  return write();
}
