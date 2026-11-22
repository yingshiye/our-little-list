import { useEffect, useRef, useState, type CSSProperties, type FormEvent, type ReactNode, type Ref } from 'react';
import { AnimatePresence, motion, useIsPresent } from 'motion/react';
import { enter, fadeOut, layout, liftIn, settled } from '../motion';
import { RollingCount, WritingControl } from './MotionFeedback';
import { addComment, commentLength, commentLimit, deleteComment, loadSocial, reactionSummary, setReaction, sortComments, type SocialData } from '../lib/social';
import type { Profile, Reaction } from '../lib/types';
import { FocusError, useFeedback } from './Feedback';
import { Avatar, defaultColors } from './Avatar';
import { ConfirmDelete, Field, useWrite } from './ShoppingForms';

type Person = Pick<Profile, 'user_id' | 'display_name' | 'animal' | 'color'>;
export type SocialPeople = { me: Person; partner: Person };

const timestamp = new Intl.DateTimeFormat('en-US', {
  month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', hour12: true,
});
const empty: SocialData = { comments: [], reactions: [] };

function NoteRow({ ref, children }: { ref?: Ref<HTMLLIElement>; children: ReactNode }) {
  const present = useIsPresent();
  return <motion.li ref={ref} inert={!present} layout="position" initial={liftIn} animate={settled}
    exit={fadeOut} transition={{ ...enter, layout }}>{children}</motion.li>;
}

export function ItemTalk({ itemId, people, onDeleted }: { onDeleted?: (name: string) => void; itemId: string; people: SocialPeople }) {
  const myId = people.me.user_id;
  const [data, setData] = useState<SocialData | null>(null);
  const [loadError, setLoadError] = useState('');
  const [warning, setWarning] = useState('');
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [popping, setPopping] = useState<Reaction['emoji'] | null>(null);
  const [sentId, setSentId] = useState<string>();
  const input = useRef<HTMLTextAreaElement>(null);
  const sentNote = useRef<HTMLLIElement>(null);
  const revision = useRef(0);
  const write = useWrite();
  const notice = useFeedback();

  useEffect(() => {
    let active = true;
    let reading = false;
    async function read() {
      // Odd revisions mark an in-flight write. Ignore reads started before it.
      if (reading || revision.current % 2 !== 0) return;
      reading = true;
      const version = revision.current;
      try {
        const loaded = await loadSocial();
        if (!active || version !== revision.current) return;
        setData({
          comments: loaded.comments.filter(note => note.item_id === itemId),
          reactions: loaded.reactions.filter(row => row.item_id === itemId),
        });
        setLoadError('');
      } catch {
        if (active && version === revision.current) setLoadError('Could not load notes and reactions. We’ll try again shortly.');
      } finally {
        reading = false;
      }
    }

    void read();
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') void read();
    }, 30_000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [itemId, myId]);

  useEffect(() => {
    if (sentId) sentNote.current?.scrollIntoView({ block: 'nearest' });
  }, [sentId]);

  function run(action: () => Promise<void>) {
    void write.run(async () => {
      revision.current++;
      try {
        await action();
      } finally {
        revision.current++;
      }
    });
  }

  function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!data) return;
    run(async () => {
      notice.clear();
      setSending(true);
      try {
        const note = await addComment(itemId, myId, draft);
        setData({ ...data, comments: sortComments([...data.comments, note]) });
        setDraft(current => current === draft ? '' : current);
        setSentId(note.id);
        notice.show('Note sent');
        input.current?.focus({ preventScroll: true });
      } finally {
        setSending(false);
      }
    });
  }

  function react(emoji: Reaction['emoji'], pressed: boolean) {
    if (!data) return;
    run(async () => {
      const target = pressed ? null : emoji;
      setPopping(target);
      if (target && typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function'
        && typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === false) {
        navigator.vibrate(10);
      }
      const others = data.reactions.filter(row => row.user_id !== myId);
      const optimistic: Reaction[] = target === null ? [] : [
        { item_id: itemId, user_id: myId, emoji: target, created_at: new Date().toISOString() },
      ];
      setWarning('');
      setData({ ...data, reactions: [...others, ...optimistic] });
      try {
        const result = await setReaction(itemId, myId, target, data.reactions);
        setData({ ...data, reactions: [...others, ...result.reactions] });
        setWarning(result.warning ?? '');
      } catch (error) {
        setPopping(null);
        setData(data);
        throw error;
      }
    });
  }

  const { comments, reactions } = data ?? empty;
  const length = commentLength(draft);
  return <section className="item-talk" aria-label="Talk about it">
    <h2>Talk about it</h2>
    <div className="reaction-buttons" role="group" aria-label="Reactions">
      {reactionSummary(reactions, itemId, myId).map(({ emoji, label, symbol, count, pressed }) => {
        const countId = `reaction-count-${itemId}-${emoji}`;
        return <button key={emoji} type="button" aria-label={label} aria-describedby={countId} aria-pressed={pressed}
          disabled={!data || write.busy} onClick={() => react(emoji, pressed)}>
          <span className="reaction-emoji" data-pop={pressed && popping === emoji ? true : undefined} aria-hidden="true">{symbol}</span> <RollingCount id={countId} count={count} />
        </button>;
      })}
    </div>
    {warning && <FocusError message={warning} />}
    {loadError && <p role="status">{loadError}</p>}
    {!data && !loadError && <p role="status">Opening notes…</p>}
    {data && comments.length === 0 && <p>No notes yet. Say hi.</p>}
    <ul className="comment-list">
      <AnimatePresence mode="popLayout">
      {comments.map(note => {
        const mine = note.author_id === myId;
        const author = mine ? people.me : people.partner;
        const known = author.user_id === note.author_id;
        const color = known ? author.color : defaultColors.bear;
        return <NoteRow key={note.id} ref={note.id === sentId ? sentNote : undefined}>
          <div className="comment-meta">
            <span className="comment-author" style={{ '--personal': color } as CSSProperties}>
              <span aria-hidden="true"><Avatar animal={known ? author.animal : 'bear'} color={color} size={24} /></span>
              <strong>{author.display_name}</strong>
            </span>
            <time dateTime={note.created_at}>{timestamp.format(new Date(note.created_at))}</time>
          </div>
          <p className="comment-body">{note.body}</p>
          {mine && <ConfirmDelete label="note" buttonLabel="Delete" busy={write.busy} onDelete={() => {
            run(async () => {
              await deleteComment(note.id);
              onDeleted?.(note.body);
              setData(current => current && { ...current, comments: current.comments.filter(row => row.id !== note.id) });
            });
          }} />}
        </NoteRow>;
      })}
      </AnimatePresence>
    </ul>
    <form onSubmit={send}>
      <Field label="Write a note"><textarea ref={input} value={draft} onChange={e => setDraft(e.target.value)}
        onPaste={e => e.stopPropagation()} /></Field>
      <div className="actions">
        <WritingControl busy={sending}><button disabled={!data || write.busy}>Send</button></WritingControl>
        {notice.feedback}
        {length > 450 && <span className="comment-counter" role="status">
          {length > commentLimit ? `${length - commentLimit} over the limit` : `${commentLimit - length} left`}
        </span>}
      </div>
    </form>
    {write.error && <FocusError message={write.error} />}
  </section>;
}
