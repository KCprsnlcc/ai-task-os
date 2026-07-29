/**
 * Composer — the bottom AI prompt input with quick-action suggestions.
 *
 * Supports file attachments (Paperclip) and voice input (Mic).
 * Attachments are read as text for text-like files, or summarized as
 * metadata placeholders for images and other binary files, then appended
 * to the outgoing message. Voice input uses the Web Speech API.
 */

import { useState, useRef, useEffect } from 'react';
import { Send, Square, Paperclip, Mic, Sparkles, X, Check } from 'lucide-react';
import { AI_MODELS, DEFAULT_MODEL } from '@tusk/shared';
import { Button, Select, SelectContent, SelectItem, SelectTrigger, SelectValue, Textarea } from '@/components/ui';
import { useAgent } from '@/hooks/use-agent';
import { toast } from '@/store/notification-store';
import { useAgentStore } from '@/store/agent-store';
import { cn } from '@/lib/utils';
import { SUGGESTIONS, MAX_MESSAGE_LENGTH, MESSAGE_COUNTER_THRESHOLD } from './chat-constants';

// Minimal Web Speech API typing — the standard lib does not ship these.
// Kept loose (`any`) intentionally; do not expand into a separate .d.ts.
type SpeechRecognitionLike = {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  start: () => void;
  stop: () => void;
  abort: () => void;
  onresult: ((event: any) => void) | null;
  onerror: ((event: any) => void) | null;
  onend: ((event: any) => void) | null;
};

const TEXT_EXTENSIONS = new Set([
  'txt',
  'md',
  'json',
  'csv',
  'js',
  'ts',
  'py',
  'html',
  'css',
  'xml',
  'yaml',
  'yml',
]);

const IMAGE_EXTENSIONS = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp']);

function extOf(name: string): string {
  const i = name.lastIndexOf('.');
  return i >= 0 ? name.slice(i + 1).toLowerCase() : '';
}

function isImage(file: File): boolean {
  return file.type.startsWith('image/') || IMAGE_EXTENSIONS.has(extOf(file.name));
}

function isText(file: File): boolean {
  if (file.type.startsWith('text/')) return true;
  const t = file.type;
  if (t === 'application/json' || t === 'application/xml' || t === 'application/yaml') return true;
  return TEXT_EXTENSIONS.has(extOf(file.name));
}

/** Build the outgoing message text by appending attachment contents to `base`. */
async function buildMessageWithAttachments(base: string, files: File[]): Promise<string> {
  let out = base;
  for (const file of files) {
    if (isText(file)) {
      const content = await file.text();
      out += `\n\n--- Attached: ${file.name} ---\n${content}\n--- End attachment ---`;
    } else if (isImage(file)) {
      out += `\n\n[Attached image: ${file.name} (${file.type}, ${file.size} bytes)]`;
    } else {
      out += `\n\n[Attached file: ${file.name} (${file.type || 'unknown type'}, ${file.size} bytes)]`;
    }
  }
  return out;
}

export function Composer() {
  const [value, setValue] = useState('');
  const [attachments, setAttachments] = useState<File[]>([]);
  const [isRecording, setIsRecording] = useState(false);
  const [interim, setInterim] = useState('');
  // Selected OpenRouter model slug. Persisted across sends; defaults to the
  // shared DEFAULT_MODEL. Passed through useAgent → runAgentStream → the
  // agent's /agent/run body, where it's validated against ALLOWED_MODELS.
  const [model, setModel] = useState<string>(DEFAULT_MODEL);
  const { send, stop, status } = useAgent();
  const suggestions = useAgentStore((s) => s.suggestions);
  const selectedSuggestions = useAgentStore((s) => s.selectedSuggestions);
  const toggleSuggestion = useAgentStore((s) => s.toggleSuggestion);
  const clearSuggestions = useAgentStore((s) => s.clearSuggestions);
  const ref = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const busy = status !== 'idle';

  // Web Speech API availability (guarded for unsupported browsers).
  const SpeechRecognitionCtor =
    (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
  const voiceSupported = Boolean(SpeechRecognitionCtor);

  useEffect(() => {
    if (ref.current) {
      ref.current.style.height = 'auto';
      ref.current.style.height = Math.min(ref.current.scrollHeight, 200) + 'px';
    }
  }, [value]);

  const submit = async () => {
    if (busy) return;
    // In multi mode, prepend any selected suggestion chips to the typed text.
    const selected = useAgentStore.getState().selectedSuggestions;
    const typed = value;
    const combinedTyped = selected.length > 0
      ? [...selected, typed].filter(Boolean).join(' ')
      : typed;
    if (combinedTyped.length > MAX_MESSAGE_LENGTH) {
      toast.error('Message too long', `Keep it under ${MAX_MESSAGE_LENGTH} characters.`);
      return;
    }
    const files = attachments;
    const combined = await buildMessageWithAttachments(combinedTyped, files);
    if (combined.length > MAX_MESSAGE_LENGTH) {
      toast.error(
        'Message too long',
        `Attachments push the message over ${MAX_MESSAGE_LENGTH} characters. Trim or remove some.`,
      );
      return;
    }
    send(combined, model);
    setValue('');
    setAttachments([]);
    setInterim('');
    clearSuggestions();
  };

  const overLimit = value.length > MAX_MESSAGE_LENGTH;
  const showCounter = value.length > MESSAGE_COUNTER_THRESHOLD;

  const pickFiles = () => fileInputRef.current?.click();

  const removeAttachment = (idx: number) => {
    setAttachments((prev) => prev.filter((_, i) => i !== idx));
  };

  const toggleRecording = () => {
    if (!voiceSupported) {
      toast.error('Voice input not supported in this browser');
      return;
    }
    if (isRecording) {
      recognitionRef.current?.stop();
      return;
    }
    const recognition: SpeechRecognitionLike = new SpeechRecognitionCtor();
    recognition.continuous = true;
    recognition.interimResults = true;
    recognition.lang = 'en-US';

    let finalBuffer = '';

    // Track the committed final text length so interim/final updates can
    // cleanly replace only the spoken portion without clobbering user edits.
    let finalBaseLen = value.length;
    let finalBaseLenPrefix = value;

    recognition.onresult = (event: any) => {
      let interimText = '';
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const result = event.results[i];
        if (result.isFinal) {
          finalBuffer += result[0].transcript;
        } else {
          interimText += result[0].transcript;
        }
      }
      // Replace the previously-committed final portion + interim with the
      // latest final buffer, so the textarea reflects accumulated finals.
      setValue((prev) => {
        const base = prev.slice(finalBaseLen);
        return finalBaseLenPrefix + finalBuffer + base;
      });
      setInterim(interimText);
    };

    recognition.onerror = () => {
      setIsRecording(false);
      setInterim('');
    };

    recognition.onend = () => {
      setIsRecording(false);
      setInterim('');
    };

    recognitionRef.current = recognition;
    setIsRecording(true);
    try {
      recognition.start();
    } catch {
      setIsRecording(false);
    }
  };

  return (
    <div className="border-t bg-background px-4 pb-4 pt-3">
      <div className="mx-auto max-w-3xl">
        {/* AI-generated suggestion chips (ephemeral) take priority over the
            static SUGGESTIONS fallback when present. Single mode = click sends
            immediately; multi mode = toggle + Enter sends combined text. */}
        {value.trim().length === 0 && !busy && attachments.length === 0 && (
          <div className="mb-2">
            {suggestions ? (
              <div className="flex flex-wrap items-center gap-1.5">
                {suggestions.items.map((s) => {
                  const selected = selectedSuggestions.includes(s);
                  if (suggestions.mode === 'single') {
                    return (
                      <button
                        key={s}
                        onClick={() => send(s, model)}
                        className="group inline-flex items-center gap-1 rounded-full border bg-muted/40 px-2.5 py-1 text-xs text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                      >
                        <span>{s}</span>
                        <Send className="h-3 w-3 opacity-50 transition-opacity group-hover:opacity-100" />
                      </button>
                    );
                  }
                  return (
                    <button
                      key={s}
                      onClick={() => toggleSuggestion(s)}
                      className={cn(
                        'inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-xs transition-colors',
                        selected
                          ? 'border-primary bg-primary/10 text-primary'
                          : 'bg-muted/40 text-muted-foreground hover:bg-accent hover:text-foreground',
                      )}
                    >
                      {selected && <Check className="h-3 w-3" />}
                      <span>{s}</span>
                    </button>
                  );
                })}
                <button
                  onClick={clearSuggestions}
                  className="rounded-full p-1 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                  aria-label="Dismiss suggestions"
                >
                  <X className="h-3 w-3" />
                </button>
              </div>
            ) : (
              <div className="flex flex-wrap gap-1.5">
                {SUGGESTIONS.map((s) => (
                  <button
                    key={s}
                    onClick={() => setValue(s)}
                    className="rounded-full border bg-muted/40 px-2.5 py-1 text-xs text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                  >
                    {s}
                  </button>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Model switcher — locked while a run is in flight (busy) so the
            chosen model can't change mid-stream. The selected slug is sent
            on the next /agent/run and validated server-side. */}
        <div className="mb-2 flex items-center gap-2">
          <Sparkles className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
          <Select value={model} onValueChange={setModel} disabled={busy}>
            <SelectTrigger className="h-7 w-auto gap-1 border-none bg-muted/40 px-2 py-0 text-xs shadow-none focus:ring-1">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {AI_MODELS.map((m) => (
                <SelectItem key={m.id} value={m.id} className="text-xs">
                  {m.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        {attachments.length > 0 && (
          <div className="mb-2 flex flex-wrap gap-1.5">
            {attachments.map((file, idx) => (
              <span
                key={`${file.name}-${idx}`}
                className="inline-flex items-center gap-1.5 rounded-md border bg-muted/40 py-1 pl-1 pr-1.5 text-xs"
              >
                {isImage(file) ? (
                  <img
                    src={URL.createObjectURL(file)}
                    alt={file.name}
                    className="h-5 w-5 rounded object-cover"
                  />
                ) : (
                  <Paperclip className="h-3.5 w-3.5 text-muted-foreground" />
                )}
                <span className="max-w-[160px] truncate">{file.name}</span>
                <button
                  onClick={() => removeAttachment(idx)}
                  className="rounded-sm text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                  aria-label={`Remove ${file.name}`}
                >
                  <X className="h-3 w-3" />
                </button>
              </span>
            ))}
          </div>
        )}

        <div className="flex items-end gap-2 rounded-xl border bg-card p-2 shadow-sm focus-within:ring-2 focus-within:ring-ring">
          <input
            ref={fileInputRef}
            type="file"
            multiple
            className="hidden"
            onChange={(e) => {
              const picked = e.target.files;
              if (picked && picked.length > 0) {
                setAttachments((prev) => [...prev, ...Array.from(picked)]);
              }
              e.target.value = '';
            }}
          />
          <Button
            variant="ghost"
            size="icon"
            className="h-8 w-8 shrink-0"
            aria-label="Attach files"
            onClick={pickFiles}
          >
            <Paperclip className="h-4 w-4" />
          </Button>
          <Textarea
            ref={ref}
            value={value}
            data-composer
            onChange={(e) => setValue(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                if (!overLimit) submit();
              }
            }}
            placeholder="Message the AI… it can create, complete, delete, and organize your tasks."
            rows={1}
            className={cn(
              'min-h-[40px] flex-1 resize-none border-0 bg-transparent px-1 shadow-none focus-visible:ring-0',
            )}
          />
          <Button
            variant="ghost"
            size="icon"
            className={cn('h-8 w-8 shrink-0', isRecording && 'relative')}
            aria-label={isRecording ? 'Stop voice input' : 'Start voice input'}
            disabled={!voiceSupported}
            onClick={toggleRecording}
          >
            <Mic className={cn('h-4 w-4', isRecording && 'text-red-500')} />
            {isRecording && (
              <span className="absolute inset-0 rounded-md ring-2 ring-red-500/60 animate-pulse" />
            )}
          </Button>
          {busy ? (
            <Button
              variant="destructive"
              size="icon"
              className="h-8 w-8 shrink-0"
              onClick={stop}
              aria-label="Stop"
            >
              <Square className="h-4 w-4" />
            </Button>
          ) : (
            <Button
              size="icon"
              className="h-8 w-8 shrink-0"
              onClick={submit}
              disabled={(!value.trim() && attachments.length === 0) || overLimit}
              aria-label="Send"
            >
              <Send className="h-4 w-4" />
            </Button>
          )}
        </div>

        {showCounter && (
          <div className="mt-1 flex justify-end text-[11px]">
            <span
              className={cn(overLimit ? 'font-medium text-destructive' : 'text-muted-foreground')}
            >
              {value.length} / {MAX_MESSAGE_LENGTH}
            </span>
          </div>
        )}

        {isRecording && interim && (
          <p className="mt-1.5 truncate text-[11px] text-muted-foreground">Listening: {interim}</p>
        )}

        <p className="mt-1.5 flex items-center justify-center gap-1 text-center text-[11px] text-muted-foreground">
          <Sparkles className="h-3 w-3" /> The AI operates your tasks autonomously via tools. Press
          Enter to send.
        </p>
      </div>
    </div>
  );
}
