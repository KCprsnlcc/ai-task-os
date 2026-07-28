/** TaskInspector — right context panel showing the selected task's metadata. */

import { useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { X, Calendar, Flag, Tag, Clock, FileText, Archive, RotateCcw, Trash2, Folder, Bell } from 'lucide-react';
import { Button, Separator, Badge, Skeleton, Select, SelectTrigger, SelectValue, SelectContent, SelectItem, Input } from '@/components/ui';
import { PriorityBadge } from './PriorityBadge';
import { useTask, useLifecycle, useDeleteTask, useUpdateTask, useCategories, useLabels } from '@/hooks/use-tasks';
import { useConversationStore } from '@/store/conversation-store';
import { useSettingsStore } from '@/store/settings-store';
import { formatDate, dueLabel, isOverdue, cn } from '@/lib/utils';

export function TaskInspector() {
  const open = useSettingsStore((s) => s.contextPanelOpen);
  const setContextPanel = useSettingsStore((s) => s.setContextPanel);
  const inspectedId = useConversationStore((s) => s.inspectedTaskId);
  const setInspected = useConversationStore((s) => s.setInspectedTask);
  const { data: task, isLoading } = useTask(inspectedId);
  const lifecycle = useLifecycle();
  const del = useDeleteTask();
  const update = useUpdateTask();
  const { data: categories = [] } = useCategories();
  const { data: labels = [] } = useLabels();

  return (
    <AnimatePresence>
      {open && inspectedId && (
        <motion.aside
          initial={{ width: 0, opacity: 0 }}
          animate={{ width: 320, opacity: 1 }}
          exit={{ width: 0, opacity: 0 }}
          transition={{ duration: 0.2 }}
          className="overflow-hidden border-l bg-card/50"
        >
          <div className="flex h-full w-80 flex-col">
            <div className="flex items-center justify-between border-b px-4 py-3">
              <span className="text-sm font-medium">Task details</span>
              <Button
                variant="ghost"
                size="icon"
                className="h-7 w-7"
                onClick={() => {
                  setInspected(null);
                  setContextPanel(false);
                }}
              >
                <X className="h-4 w-4" />
              </Button>
            </div>

            {isLoading || !task ? (
              <div className="space-y-3 p-4">
                <Skeleton className="h-6 w-3/4" />
                <Skeleton className="h-4 w-1/2" />
                <Skeleton className="h-24 w-full" />
              </div>
            ) : (
              <div className="flex-1 overflow-auto p-4">
                <h2 className={cn('text-base font-semibold', task.status === 'completed' && 'line-through opacity-60')}>
                  {task.title}
                </h2>

                <div className="mt-3 flex flex-wrap items-center gap-2">
                  <PriorityBadge priority={task.priority} />
                  <Badge variant="outline">{task.status}</Badge>
                </div>

                <Separator className="my-4" />

                <dl className="space-y-3 text-sm">
                  <Row icon={Calendar} label="Due">
                    {task.dueDate ? (
                      <span className={cn(isOverdue(task.dueDate) && task.status === 'active' && 'text-destructive')}>
                        {formatDate(task.dueDate, { withTime: true })} · {dueLabel(task.dueDate)}
                      </span>
                    ) : '—'}
                  </Row>
                  <Row icon={Bell} label="Reminder">
                    <ReminderInput
                      value={task.reminderAt ?? null}
                      onChange={(value) => update.mutate({ id: task.id, reminderAt: value ? new Date(value).toISOString() : null })}
                    />
                  </Row>
                  <Row icon={Flag} label="Priority">{task.priority}</Row>
                  <Row icon={Folder} label="Category">
                    <Select
                      value={task.categoryId ?? '__none'}
                      onValueChange={(v) => update.mutate({ id: task.id, categoryId: v === '__none' ? null : v })}
                    >
                      <SelectTrigger className="h-7 w-40 text-xs">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="__none">None</SelectItem>
                        {categories.map((c) => (
                          <SelectItem key={c.id} value={c.id}>
                            <span className="flex items-center gap-1.5">
                              {c.color && <ColorDot color={c.color} />}
                              {c.name}
                            </span>
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </Row>
                  <Row icon={Clock} label="Estimate">{task.estimatedMinutes ? `${task.estimatedMinutes} min` : '—'}</Row>
                  <Row icon={Tag} label="Labels">
                    <div className="flex flex-col items-end gap-1">
                      <div className="flex flex-wrap justify-end gap-1">
                        {task.labels.length ? task.labels.map((l) => (
                          <Badge key={l} variant="secondary" className="gap-1 text-[10px]">
                            {l}
                            <button
                              type="button"
                              className="ml-0.5 rounded-sm hover:bg-foreground/20"
                              onClick={() => update.mutate({ id: task.id, labels: task.labels.filter((x) => x !== l) })}
                              aria-label={`Remove ${l}`}
                            >
                              <X className="h-2.5 w-2.5" />
                            </button>
                          </Badge>
                        )) : <span className="text-muted-foreground">—</span>}
                      </div>
                      <LabelInput
                        existing={task.labels}
                        suggestions={labels.map((l) => l.name)}
                        onAdd={(name) => {
                          if (!name || task.labels.includes(name)) return;
                          update.mutate({ id: task.id, labels: [...task.labels, name] });
                        }}
                      />
                    </div>
                  </Row>
                  <Row icon={FileText} label="Created">{formatDate(task.createdAt, { withTime: true })}</Row>
                </dl>

                {(task.description || task.notes) && (
                  <>
                    <Separator className="my-4" />
                    {task.description && (
                      <div className="mb-3">
                        <p className="mb-1 text-xs font-medium uppercase text-muted-foreground">Description</p>
                        <p className="text-sm">{task.description}</p>
                      </div>
                    )}
                    {task.notes && (
                      <div>
                        <p className="mb-1 text-xs font-medium uppercase text-muted-foreground">Notes</p>
                        <p className="whitespace-pre-wrap text-sm text-muted-foreground">{task.notes}</p>
                      </div>
                    )}
                  </>
                )}

                <Separator className="my-4" />
                <div className="flex flex-wrap gap-2">
                  <Button size="sm" variant="outline" onClick={() => lifecycle.mutate({ id: task.id, action: task.status === 'completed' ? 'uncomplete' : 'complete' })}>
                    {task.status === 'completed' ? 'Mark active' : 'Complete'}
                  </Button>
                  {task.status === 'archived' ? (
                    <Button size="sm" variant="outline" onClick={() => lifecycle.mutate({ id: task.id, action: 'restore' })}>
                      <RotateCcw className="mr-1.5 h-3.5 w-3.5" /> Restore
                    </Button>
                  ) : (
                    <Button size="sm" variant="outline" onClick={() => lifecycle.mutate({ id: task.id, action: 'archive' })}>
                      <Archive className="mr-1.5 h-3.5 w-3.5" /> Archive
                    </Button>
                  )}
                  <Button size="sm" variant="outline" className="text-destructive" onClick={() => { del.mutate(task.id); setInspected(null); setContextPanel(false); }}>
                    <Trash2 className="mr-1.5 h-3.5 w-3.5" /> Delete
                  </Button>
                </div>
              </div>
            )}
          </div>
        </motion.aside>
      )}
    </AnimatePresence>
  );
}

function Row({ icon: Icon, label, children }: { icon: typeof Calendar; label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-3">
      <dt className="flex items-center gap-2 text-muted-foreground">
        <Icon className="h-3.5 w-3.5" /> {label}
      </dt>
      <dd className="text-right">{children}</dd>
    </div>
  );
}

function ColorDot({ color }: { color: string }) {
  return <span className="inline-block h-2.5 w-2.5 shrink-0 rounded-full" style={{ backgroundColor: color }} />;
}

/** Native HTML5 datetime-local picker for a task reminder. */
function ReminderInput({ value, onChange }: { value: string | null; onChange: (value: string) => void }) {
  // datetime-local inputs expect YYYY-MM-DDTHH:MM (no seconds/timezone).
  const localValue = value ? new Date(value).toISOString().slice(0, 16) : '';
  return (
    <div className="flex items-center gap-1.5">
      <input
        type="datetime-local"
        value={localValue}
        onChange={(e) => onChange(e.target.value)}
        className="h-7 w-44 rounded-md border border-input bg-background px-2 py-1 text-xs shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      />
      {value && (
        <button
          type="button"
          onClick={() => onChange('')}
          className="rounded-sm text-muted-foreground hover:bg-foreground/20 hover:text-foreground"
          aria-label="Clear reminder"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      )}
    </div>
  );
}

function LabelInput({
  existing,
  suggestions,
  onAdd,
}: {
  existing: string[];
  suggestions: string[];
  onAdd: (name: string) => void;
}) {
  const [value, setValue] = useState('');
  const filtered = value
    ? suggestions.filter((s) => s.toLowerCase().includes(value.toLowerCase()) && !existing.includes(s))
    : [];
  const submit = () => {
    const name = value.trim();
    if (name) {
      onAdd(name);
      setValue('');
    }
  };
  return (
    <div className="relative w-40">
      <Input
        value={value}
        onChange={(e) => setValue(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            submit();
          }
        }}
        placeholder="Add label…"
        className="h-7 text-xs"
      />
      {filtered.length > 0 && value && (
        <div className="absolute right-0 top-full z-10 mt-1 w-full rounded-md border bg-popover p-1 shadow-md">
          {filtered.slice(0, 5).map((s) => (
            <button
              key={s}
              type="button"
              className="block w-full rounded-sm px-2 py-1 text-left text-xs hover:bg-accent"
              onClick={() => {
                onAdd(s);
                setValue('');
              }}
            >
              {s}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
