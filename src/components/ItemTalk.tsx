import { useEffect, useRef, useState, type CSSProperties, type FormEvent, type ReactNode, type Ref } from 'react';
import { AnimatePresence, motion, useIsPresent } from 'motion/react';
import { enter, fadeOut, layout, liftIn, settled } from '../motion';
import { RollingCount, WritingControl } from './MotionFeedback';
import { addComment, commentLength, commentLimit, deleteComment, loadSocial, reactionSummary, setReaction, sortComments, type SocialData } from '../lib/social';
import type { Profile, Reaction } from '../lib/types';
import { FocusError, Icon, useFeedback } from './Feedback';
import { Avatar, defaultColors } from './Avatar';
import { useWrite } from './ShoppingForms';
import { useSlowLoad } from './Loading';

type Person = Pick<Profile, 'user_id' | 'display_name' | 'animal' | 'color'>;
export type SocialPeople = { me: Person; partner: Person };

const timestamp = new Intl.DateTimeFormat('en-US', {
  month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', hour12: true,
});
const empty: SocialData = { comments: [], reactions: [] };

function NoteRow({ ref, mine, children }: { ref?: Ref<HTMLLIElement>; mine: boolean; children: ReactNode }) {
  const present = useIsPresent();
  return <motion.li ref={ref} data-mine={mine || undefined} inert={!present} layout="position" initial={liftIn} animate={settled}
    exit={fadeOut} transition={{ ...enter, layout }}>{children}</motion.li>;
}

export function ItemTalk({ itemId, people, mode = 'partner', onDeleted, children }: {
  itemId: string;
  people: SocialPeople;
  mode?: 'chat' | 'edit' | 'partner';
  onDeleted?: (name: string) => void;
  children?: ReactNode;
}) {
  const myId = people.me.user_id;
  const [data, setData] = useState<SocialData | null>(null);
  const [loadError, setLoadError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const loading = !data && !loadError;
  const slow = useSlowLoad(loading, attempt);
  const [warning, setWarning] = useState('');
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [popping, setPopping] = useState<Reaction['emoji'] | null>(null);
  const [sentId, setSentId] = useState<string>();
  const [expanded, setExpanded] = useState(false);
  const open = mode !== 'edit' || expanded;
  const input = useRef<HTMLTextAreaElement>(null);
  const thread = useRef<HTMLUListElement>(null);
  const composer = useRef<HTMLDivElement>(null);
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
          comments: sortComments(loaded.comments.filter(note => note.item_id === itemId)),
          reactions: loaded.reactions.filter(row => row.item_id === itemId),
        });
        setLoadError('');
      } catch {
        if (active && version === revision.current) setLoadError('Could not load notes and reactions.');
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
  }, [itemId, myId, attempt]);

  const loaded = data !== null;
  useEffect(() => {
    if (open && loaded && thread.current) thread.current.scrollTop = thread.current.scrollHeight;
  }, [open, loaded, sentId]);

  useEffect(() => {
    const field = input.current;
    if (!field) return;
    const fit = () => {
      field.style.height = 'auto';
      field.style.height = `${field.scrollHeight + field.offsetHeight - field.clientHeight}px`;
    };
    fit();
    window.addEventListener('resize', fit);
    return () => window.removeEventListener('resize', fit);
  }, [open, draft]);

  useEffect(() => {
    const footer = composer.current;
    if (!open || !footer) return;
    const root = footer.ownerDocument.documentElement;
    const measure = () => root.style.setProperty('--note-composer-height', `${footer.offsetHeight}px`);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(footer);

    const viewport = window.visualViewport;
    const followKeyboard = () => {
      if (!viewport) return;
      const offset = viewport.scale === 1 ? window.innerHeight - viewport.height - viewport.offsetTop : 0;
      root.style.setProperty('--note-composer-keyboard', `${Math.max(0, offset)}px`);
    };
    followKeyboard();
    viewport?.addEventListener('resize', followKeyboard);
    viewport?.addEventListener('scroll', followKeyboard);
    return () => {
      observer.disconnect();
      viewport?.removeEventListener('resize', followKeyboard);
      viewport?.removeEventListener('scroll', followKeyboard);
      root.style.removeProperty('--note-composer-height');
      root.style.removeProperty('--note-composer-keyboard');
    };
  }, [open]);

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
    if (!data || write.busy || !length || length > commentLimit) return;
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
  const choices = reactionSummary(reactions, itemId, myId);
  const totalReactions = choices.reduce((total, choice) => total + choice.count, 0);
  const threadId = `note-thread-${itemId}`;
  const composerId = `note-composer-${itemId}`;
  const counterId = `note-counter-${itemId}`;
  return <>
    <section className={mode === 'chat' ? 'item-talk item-talk-chat' : 'item-talk'} aria-label="Talk about it">
      <h2 className={mode === 'partner' ? undefined : 'visually-hidden'}>Talk about it</h2>
      {mode === 'edit' && <button className="note-chip" type="button" aria-expanded={expanded}
        aria-controls={`${threadId} ${composerId}`} onClick={() => setExpanded(value => !value)}>
        {data ? `${comments.length} ${comments.length === 1 ? 'note' : 'notes'}` : 'Notes'}
        {totalReactions > 0 && <><span aria-hidden="true"> · ♥ {totalReactions}</span>
          <span className="visually-hidden">, {totalReactions} {totalReactions === 1 ? 'reaction' : 'reactions'}</span></>}
      </button>}
      <div id={threadId} hidden={!open}>
        {open && <>
          {loadError && <p role="status">{loadError}</p>}
          {loading && <>
            <p role="status">{slow ? 'Notes are taking longer than usual.' : 'Opening notes…'}</p>
            <div aria-busy="true"><div className="skeleton-block skeleton-line" aria-hidden="true" /></div>
          </>}
          {(loadError || slow) && <button type="button" onClick={() => { setLoadError(''); setAttempt(n => n + 1); }}>Try again</button>}
          {data && comments.length === 0 && <p>No notes yet. Say hi.</p>}
          <ul className="comment-list" ref={thread} tabIndex={comments.length ? 0 : undefined} aria-label="Notes">
            <AnimatePresence mode="popLayout">
              {comments.map(note => {
                const mine = note.author_id === myId;
                const author = mine ? people.me : people.partner;
                const known = author.user_id === note.author_id;
                const color = known ? author.color : defaultColors.bear;
                return <NoteRow key={note.id} mine={mine}>
                  <div className="comment-meta">
                    <span className="comment-author" style={{ '--personal': color } as CSSProperties}>
                      <span aria-hidden="true"><Avatar animal={known ? author.animal : 'bear'} color={color} size={24} /></span>
                      <strong>{author.display_name}</strong>
                    </span>
                    <time dateTime={note.created_at}>{timestamp.format(new Date(note.created_at))}</time>
                  </div>
                  <div className="comment-main">
                    <p className="comment-body">{note.body}</p>
                    {mine && <button type="button" className="icon-delete" aria-label="Delete note" disabled={write.busy} onClick={() => {
                      run(async () => {
                        await deleteComment(note.id);
                        onDeleted?.(note.body);
                        setData(current => current && { ...current, comments: current.comments.filter(row => row.id !== note.id) });
                      });
                    }}><Icon kind="trash" /></button>}
                  </div>
                </NoteRow>;
              })}
            </AnimatePresence>
          </ul>
        </>}
      </div>
    </section>
    {children}
    <div id={composerId} className="note-composer" hidden={!open} ref={composer}>
      {open && <>
        <div className="reaction-buttons" role="group" aria-label="Reactions">
          {choices.map(({ emoji, label, symbol, count, pressed }) => {
            const countId = `reaction-count-${itemId}-${emoji}`;
            return <button key={emoji} type="button" aria-label={label} aria-describedby={countId} aria-pressed={pressed}
              disabled={!data || write.busy} onClick={() => react(emoji, pressed)}>
              <span className="reaction-emoji" data-pop={pressed && popping === emoji ? true : undefined} aria-hidden="true">{symbol}</span>
              <RollingCount id={countId} count={count} />
            </button>;
          })}
        </div>
        {warning && <FocusError message={warning} />}
        {write.error && <FocusError message={write.error} />}
        <div className="note-composer-feedback">
          {notice.feedback}
          {length > 450 && <span id={counterId} className="comment-counter" role="status">
            {length > commentLimit ? `${length - commentLimit} over the limit` : `${commentLimit - length} left`}
          </span>}
        </div>
        <form className="note-editor" onSubmit={send}>
          <textarea ref={input} rows={1} aria-label="Write a note" placeholder="Say something…"
            aria-describedby={length > 450 ? counterId : undefined} value={draft}
            onChange={e => setDraft(e.target.value)} onPaste={e => e.stopPropagation()} />
          <WritingControl busy={sending}><button className="note-send" type="submit" aria-label="Send"
            disabled={!data || write.busy || !length || length > commentLimit}>
            <svg aria-hidden="true" width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
              <path d="M10 16V4m-5 5 5-5 5 5" />
            </svg>
          </button></WritingControl>
        </form>
      </>}
    </div>
  </>;
}
