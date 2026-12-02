import { beforeEach, describe, expect, it, vi } from 'vitest';
import { addComment, deleteComment, latestFromOthers, loadSocial, reactionSummary, setReaction } from './social';
import type { Comment, Reaction } from './types';

const from = vi.hoisted(() => vi.fn());
vi.mock('./account', () => ({ client: () => ({ from }) }));

const early = '2026-11-22T12:30:00.123456Z';
const late = '2026-11-22T12:30:00.123457Z';
const note: Comment = { id: 'note', item_id: 'lamp', author_id: 'alex', body: 'A note', created_at: early };
const heart: Reaction = { item_id: 'lamp', user_id: 'alex', emoji: 'heart', created_at: early };
const fire: Reaction = { ...heart, emoji: 'love', created_at: late };

function query(result: object) {
  const builder = {
    select: vi.fn().mockReturnThis(),
    order: vi.fn().mockReturnThis(),
    range: vi.fn().mockReturnThis(),
    eq: vi.fn().mockReturnThis(),
    neq: vi.fn().mockReturnThis(),
    insert: vi.fn().mockReturnThis(),
    delete: vi.fn().mockReturnThis(),
    single: vi.fn().mockReturnThis(),
    then: (resolve: (value: object) => unknown) => Promise.resolve(result).then(resolve),
  };
  from.mockReturnValueOnce(builder);
  return builder;
}

beforeEach(() => from.mockReset());

describe('social summaries', () => {
  it('returns no preview for an empty list or when the only matching writer is me', () => {
    expect(latestFromOthers([], 'lamp', 'alex')).toBeUndefined();
    expect(latestFromOthers([note, { ...note, author_id: 'sam', item_id: 'coat' }], 'lamp', 'alex')).toBeUndefined();
  });

  it('returns the newest matching note from somebody else in an unsorted list', () => {
    const older = { ...note, id: 'older', author_id: 'sam' };
    const newer = { ...older, id: 'newer', created_at: late };
    expect(latestFromOthers([newer, { ...note, created_at: '2026-11-23T12:00:00Z' }, older], 'lamp', 'alex')).toEqual(newer);
  });

  it('counts the latest per user on the selected item and marks only my current choice', () => {
    const rows: Reaction[] = [
      fire, heart, { ...heart, user_id: 'sam', emoji: 'meh' },
      { ...fire, user_id: 'sam' }, { ...heart, item_id: 'coat', emoji: 'no', created_at: late },
    ];
    const summary = reactionSummary(rows, 'lamp', 'alex');
    expect(summary.map(({ emoji, count, pressed }) => [emoji, count, pressed])).toEqual([
      ['heart', 0, false], ['love', 2, true], ['meh', 0, false], ['no', 0, false],
    ]);
    expect(reactionSummary(rows, 'lamp', 'someone else').every(choice => !choice.pressed)).toBe(true);
  });
});

it('loads both tables in ascending, deterministic pages until each is exhausted', async () => {
  const comments = Array.from({ length: 500 }, (_, index) => ({ ...note, id: String(index) }));
  const tail = { ...note, created_at: late };
  const first = query({ data: comments, error: null });
  const reactions = query({ data: [heart], error: null });
  const second = query({ data: [tail], error: null });
  await expect(loadSocial()).resolves.toEqual({ comments: [...comments, tail], reactions: [heart] });
  expect(from.mock.calls).toEqual([['comments'], ['reactions'], ['comments']]);
  expect(first.range).toHaveBeenCalledWith(0, 499);
  expect(first.order.mock.calls).toEqual([['created_at'], ['id']]);
  expect(second.range).toHaveBeenCalledWith(500, 999);
  expect(reactions.order.mock.calls).toEqual([['created_at'], ['item_id'], ['user_id'], ['emoji']]);
});

describe('comment writes', () => {
  it.each([
    [' \n\t ', 'Say something first.'],
    ['\u5b57'.repeat(501), 'Keep it under 500 characters.'],
  ])('rejects invalid content locally with %j', async (body, message) => {
    await expect(addComment('lamp', 'alex', body)).rejects.toThrow(message);
    expect(from).not.toHaveBeenCalled();
  });

  it.each([['\u4e2d'.repeat(500)], [' Pair\n with 🧥 '.trim()], ['🔥'.repeat(500)]])(
    'sends the trimmed body when it is within the limit', async body => {
      const saved = { ...note, body };
      const insert = query({ data: saved, error: null });
      await expect(addComment('lamp', 'alex', ` \n${body}\t `)).resolves.toEqual(saved);
      expect(insert.insert).toHaveBeenCalledExactlyOnceWith({ item_id: 'lamp', author_id: 'alex', body });
    },
  );

  it('checks that the comment was deleted', async () => {
    const deletion = query({ data: { id: 'note' }, error: null });
    await deleteComment('note');
    expect(deletion.eq).toHaveBeenCalledWith('id', 'note');
    expect(deletion.single).toHaveBeenCalled();
  });
});

describe('reaction writes', () => {
  it('adds the first choice and limits cleanup to this user and item', async () => {
    const insert = query({ data: heart, error: null });
    const cleanup = query({ error: null });
    await expect(setReaction('lamp', 'alex', 'heart', [])).resolves.toEqual({ reactions: [heart] });
    expect(insert.insert).toHaveBeenCalledExactlyOnceWith({ item_id: 'lamp', user_id: 'alex', emoji: 'heart' });
    expect(cleanup.eq.mock.calls).toEqual([['item_id', 'lamp'], ['user_id', 'alex']]);
    expect(cleanup.neq).toHaveBeenCalledExactlyOnceWith('emoji', 'heart');
  });

  it('clears the selection and any older rows when the current choice is tapped', async () => {
    const deletion = query({ error: null });
    await expect(setReaction('lamp', 'alex', null, [heart, fire])).resolves.toEqual({ reactions: [] });
    expect(deletion.delete).toHaveBeenCalledOnce();
    expect(deletion.eq.mock.calls).toEqual([['item_id', 'lamp'], ['user_id', 'alex']]);
    expect(deletion.neq).not.toHaveBeenCalled();
    expect(deletion.insert).not.toHaveBeenCalled();
  });

  it('inserts the replacement before deleting the old choice', async () => {
    const insert = query({ data: fire, error: null });
    const cleanup = query({ error: null });
    await expect(setReaction('lamp', 'alex', 'love', [heart])).resolves.toEqual({ reactions: [fire] });
    expect(insert.insert.mock.invocationCallOrder[0]).toBeLessThan(cleanup.delete.mock.invocationCallOrder[0]);
    expect(cleanup.neq).toHaveBeenCalledWith('emoji', 'love');
  });

  it('accepts a duplicate insert, keeps the existing timestamp and still cleans up', async () => {
    query({ error: { code: '23505', message: 'duplicate key' } });
    const read = query({ data: heart, error: null });
    const cleanup = query({ error: null });
    await expect(setReaction('lamp', 'alex', 'heart', [fire, heart])).resolves.toEqual({ reactions: [heart] });
    expect(read.eq.mock.calls).toEqual([['item_id', 'lamp'], ['user_id', 'alex'], ['emoji', 'heart']]);
    expect(cleanup.neq).toHaveBeenCalledWith('emoji', 'heart');
  });

  it('warns after a cleanup failure and counts the latest row by server timestamp', async () => {
    query({ data: fire, error: null });
    query({ error: { message: 'Cleanup failed' } });
    query({ data: [fire, heart], error: null });
    const result = await setReaction('lamp', 'alex', 'love', [heart]);
    expect(result.warning).toContain('retry');
    expect(reactionSummary(result.reactions, 'lamp', 'alex').filter(choice => choice.pressed).map(choice => choice.emoji)).toEqual(['love']);

    query({ error: { code: '23505' } });
    query({ data: heart, error: null });
    query({ error: { message: 'Cleanup failed again' } });
    query({ error: { message: 'Offline' } });
    const fallback = await setReaction('lamp', 'alex', 'heart', result.reactions);
    expect(reactionSummary(fallback.reactions, 'lamp', 'alex').find(choice => choice.pressed)?.emoji).toBe('love');
  });

  it('leaves existing rows alone when an insert fails for another reason', async () => {
    const error = { code: '42501', message: 'Permission denied' };
    query({ error });
    await expect(setReaction('lamp', 'alex', 'love', [heart])).rejects.toEqual(error);
    expect(from).toHaveBeenCalledTimes(1);
  });
});
