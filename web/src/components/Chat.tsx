import { FormEvent, Fragment, useEffect, useRef, useState } from "react";
import { useStore } from "../state/store";

/** Markdown-lite: **bold**, *italic*, `code`. Everything else stays plain text. */
function renderInline(text: string) {
  const parts = text.split(/(\*\*[^*]+\*\*|\*[^*\n]+\*|`[^`]+`)/g);
  return parts.map((part, i) => {
    if (part.startsWith("**") && part.endsWith("**")) {
      return <strong key={i}>{part.slice(2, -2)}</strong>;
    }
    if (part.startsWith("*") && part.endsWith("*") && part.length > 2) {
      return <em key={i}>{part.slice(1, -1)}</em>;
    }
    if (part.startsWith("`") && part.endsWith("`")) {
      return <code key={i}>{part.slice(1, -1)}</code>;
    }
    return <Fragment key={i}>{part}</Fragment>;
  });
}

const SUGGESTIONS = [
  "10 mile run from Green Lake, Seattle, back to where I started — bathroom around mile 5 and 8, water halfway",
  "Bike ride from Ballard to Fremont with a bike shop stop, keep it to one big hill",
  "5k walk from Pike Place Market ending at a coffee shop",
];

export default function Chat() {
  const chat = useStore((s) => s.chat);
  const busy = useStore((s) => s.busy);
  const sendMessage = useStore((s) => s.sendMessage);
  const [draft, setDraft] = useState("");
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight });
  }, [chat]);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const text = draft.trim();
    if (!text || busy) return;
    setDraft("");
    void sendMessage(text);
  };

  return (
    <div className="chat-panel">
      <header className="chat-header">
        <h1>AI Route Planner</h1>
        <p>Describe a run, ride, or walk — stops, distance, hills and all.</p>
      </header>

      <div className="chat-messages" ref={scrollRef}>
        {chat.length === 0 && (
          <div className="chat-empty">
            <p>Try one of these:</p>
            {SUGGESTIONS.map((s) => (
              <button key={s} className="suggestion" onClick={() => void sendMessage(s)}>
                {s}
              </button>
            ))}
          </div>
        )}
        {chat.map((item, i) => {
          if (item.kind === "activity") {
            return (
              <div key={i} className="chat-activity">
                {item.text}
              </div>
            );
          }
          if (item.kind === "error") {
            return (
              <div key={i} className="chat-error">
                ⚠ {item.text}
              </div>
            );
          }
          return (
            <div key={i} className={`chat-bubble ${item.kind}`}>
              {item.kind === "assistant" ? renderInline(item.text) : item.text}
            </div>
          );
        })}
        {busy && <div className="chat-activity pulsing">thinking…</div>}
      </div>

      <form className="chat-input" onSubmit={submit}>
        <textarea
          value={draft}
          placeholder="e.g. 8 mile run from Gas Works Park, coffee at the end"
          rows={2}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              submit(e);
            }
          }}
        />
        <button type="submit" disabled={busy || !draft.trim()}>
          Send
        </button>
      </form>
    </div>
  );
}
