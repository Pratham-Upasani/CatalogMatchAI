import { MessageCircle } from 'lucide-react';
import { type FormEvent, useEffect, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { api, uiError } from './api';
import { Notice } from './ui';

interface Message {
  id: string;
  from: 'You' | 'CatalogMatchAI' | 'Built-in guidance';
  text: string;
}

export default function SupportChat() {
  const { pathname } = useLocation();
  const [open, setOpen] = useState(false);
  const [messages, setMessages] = useState<Message[]>([]);
  const [draft, setDraft] = useState('');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const input = useRef<HTMLTextAreaElement>(null);
  const transcript = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (open) input.current?.focus();
  }, [open]);
  useEffect(() => {
    if (transcript.current && messages.length) transcript.current.scrollTop = transcript.current.scrollHeight;
  }, [messages]);

  async function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const message = draft.trim();
    if (pending || !message) return;
    const id = crypto.randomUUID();
    setError('');
    setDraft('');
    setPending(true);
    const previousQuestions = messages
      .filter(({ from }) => from === 'You')
      .slice(-3)
      .map(({ text }) => text.slice(0, 400));
    setMessages((previous) => [...previous.slice(-22), { id, from: 'You', text: message }]);
    try {
      const { reply, source } = await api<{ reply: string; source: 'built-in' | 'live' }>(
        '/support-chat',
        'POST',
        { message, previousQuestions },
      );
      setMessages((previous) => [
        ...previous,
        { id: `${id}-reply`, from: source === 'built-in' ? 'Built-in guidance' : 'CatalogMatchAI', text: reply },
      ]);
    } catch (failure) {
      setMessages((previous) => previous.filter((entry) => entry.id !== id));
      setDraft(message);
      setError(uiError(failure));
    } finally {
      setPending(false);
    }
  }

  if (pathname !== '/' && pathname !== '/contact') return null;

  return (
    <aside className="support-chat" aria-label="CatalogMatchAI chat">
      <button
        type="button"
        className="button outline"
        aria-controls="support-chat-panel"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
      >
        <MessageCircle size={17} aria-hidden="true" /> {open ? 'Close chat' : 'Chat with us'}
      </button>
      <section id="support-chat-panel" aria-labelledby="support-chat-title" hidden={!open}>
        <h2 id="support-chat-title">CatalogMatchAI chat</h2>
        <p>Ask how to use CatalogMatchAI. To browse products, use the link shared by your supplier.</p>
        <div className="chat-log" role="log" ref={transcript} aria-label="Conversation">
          {messages.map((message) => (
            <p key={message.id}>
              <strong>{message.from}</strong>
              {message.text}
            </p>
          ))}
        </div>
        <form className="form" onSubmit={send}>
          <label>
            Message
            <textarea
              ref={input}
              rows={2}
              maxLength={1200}
              placeholder="How do I get a storefront link?"
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
              required
            />
          </label>
          <button className="button" type="submit" disabled={pending || !draft.trim()}>
            {pending ? 'Waiting for a reply…' : 'Send'}
          </button>
        </form>
        <Notice error>{error}</Notice>
      </section>
    </aside>
  );
}
