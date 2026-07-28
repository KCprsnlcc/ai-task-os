/** SettingsView — theme, AI preferences, keyboard shortcuts, notifications. */

import { useState } from 'react';
import { Sun, Moon, Monitor, Keyboard, Trash2, Plus } from 'lucide-react';
import { Card, CardContent, Button, Switch, Separator, Select, SelectTrigger, SelectValue, SelectContent, SelectItem, Input, Badge } from '@/components/ui';
import { useThemeStore } from '@/store/theme-store';
import {
  usePreferences,
  useUpdatePreferences,
  useCategories,
  useCreateCategory,
  useUpdateCategory,
  useDeleteCategory,
  useLabels,
  useCreateLabel,
  useUpdateLabel,
  useDeleteLabel,
} from '@/hooks/use-tasks';
import { useSettingsStore } from '@/store/settings-store';
import type { Theme, Priority } from '@ai-task-os/shared';
import { cn } from '@/lib/utils';

const SHORTCUTS = [
  { keys: '⌘ K', label: 'Open command palette' },
  { keys: '⌘ B', label: 'Toggle sidebar' },
  { keys: '⌘ /', label: 'Focus AI composer' },
  { keys: 'Enter', label: 'Send message' },
  { keys: 'Shift + Enter', label: 'Newline in composer' },
  { keys: 'Esc', label: 'Close panels / palette' },
];

export function SettingsView() {
  const theme = useThemeStore((s) => s.theme);
  const setTheme = useThemeStore((s) => s.setTheme);
  const { data: prefs } = usePreferences();
  const updatePrefs = useUpdatePreferences();
  const toggleSidebar = useSettingsStore((s) => s.toggleSidebar);
  const { data: categories = [] } = useCategories();
  const createCategory = useCreateCategory();
  const updateCategory = useUpdateCategory();
  const deleteCategory = useDeleteCategory();
  const { data: labels = [] } = useLabels();
  const createLabel = useCreateLabel();
  const updateLabel = useUpdateLabel();
  const deleteLabel = useDeleteLabel();

  return (
    <div className="flex flex-1 flex-col overflow-y-auto">
      <div className="border-b px-4 py-3">
        <h1 className="text-base font-semibold">Settings</h1>
        <p className="text-xs text-muted-foreground">Personalise your experience</p>
      </div>
      <div className="mx-auto w-full max-w-2xl space-y-4 p-4">
        <Card>
          <CardContent className="space-y-4 p-5">
            <h2 className="text-sm font-semibold">Appearance</h2>
            <div className="flex items-center justify-between">
              <span className="text-sm">Theme</span>
              <div className="flex gap-1">
                {(['light', 'dark', 'system'] as Theme[]).map((t) => (
                  <Button
                    key={t}
                    variant={theme === t ? 'default' : 'outline'}
                    size="sm"
                    onClick={() => setTheme(t)}
                    className="gap-1.5"
                  >
                    {t === 'light' ? <Sun className="h-3.5 w-3.5" /> : t === 'dark' ? <Moon className="h-3.5 w-3.5" /> : <Monitor className="h-3.5 w-3.5" />}
                    {t}
                  </Button>
                ))}
              </div>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="space-y-4 p-5">
            <h2 className="text-sm font-semibold">AI Preferences</h2>
            <Row label="Streaming responses" desc="Stream AI text as it generates">
              <Switch
                checked={prefs?.streamingEnabled ?? true}
                onCheckedChange={(v) => updatePrefs.mutate({ streamingEnabled: v })}
              />
            </Row>
            <Separator />
            <Row label="Default priority" desc="Priority for new tasks">
              <Select
                value={prefs?.defaultPriority ?? 'medium'}
                onValueChange={(v) => updatePrefs.mutate({ defaultPriority: v as Priority })}
              >
                <SelectTrigger className="w-32"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="low">Low</SelectItem>
                  <SelectItem value="medium">Medium</SelectItem>
                  <SelectItem value="high">High</SelectItem>
                  <SelectItem value="urgent">Urgent</SelectItem>
                </SelectContent>
              </Select>
            </Row>
            <Separator />
            <Row label="AI model" desc="OpenRouter model identifier">
              <span className="font-mono text-xs text-muted-foreground">{prefs?.aiModel ?? 'openai/gpt-4o-mini'}</span>
            </Row>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="space-y-4 p-5">
            <h2 className="text-sm font-semibold">Notifications</h2>
            <Row label="Enable notifications" desc="Toast alerts for task changes">
              <Switch
                checked={prefs?.notificationsEnabled ?? true}
                onCheckedChange={(v) => updatePrefs.mutate({ notificationsEnabled: v })}
              />
            </Row>
            <Separator />
            <Row label="Keyboard shortcuts" desc="Enable keyboard-first navigation">
              <Switch
                checked={prefs?.keyboardShortcutsEnabled ?? true}
                onCheckedChange={(v) => updatePrefs.mutate({ keyboardShortcutsEnabled: v })}
              />
            </Row>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="space-y-4 p-5">
            <h2 className="text-sm font-semibold">Categories &amp; Labels</h2>
            <p className="text-xs text-muted-foreground">Organise tasks with categories and labels.</p>
            <div className="grid gap-4 sm:grid-cols-2">
              <MetaColumn
                title="Categories"
                items={categories}
                onCreate={(input) => createCategory.mutate(input)}
                onUpdate={(id, patch) => updateCategory.mutate({ id, ...patch })}
                onDelete={(id) => deleteCategory.mutate(id)}
              />
              <MetaColumn
                title="Labels"
                items={labels}
                onCreate={(input) => createLabel.mutate(input)}
                onUpdate={(id, patch) => updateLabel.mutate({ id, ...patch })}
                onDelete={(id) => deleteLabel.mutate(id)}
              />
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="p-5">
            <h2 className="mb-3 flex items-center gap-2 text-sm font-semibold">
              <Keyboard className="h-4 w-4" /> Keyboard Shortcuts
            </h2>
            <div className="space-y-2">
              {SHORTCUTS.map((s) => (
                <div key={s.keys} className="flex items-center justify-between text-sm">
                  <span className="text-muted-foreground">{s.label}</span>
                  <kbd className={cn('rounded border bg-muted px-2 py-0.5 font-mono text-xs')}>{s.keys}</kbd>
                </div>
              ))}
            </div>
            <Separator className="my-4" />
            <Button variant="outline" size="sm" onClick={toggleSidebar}>Toggle sidebar (⌘B)</Button>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}

function Row({ label, desc, children }: { label: string; desc: string; children: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-4">
      <div>
        <p className="text-sm">{label}</p>
        <p className="text-xs text-muted-foreground">{desc}</p>
      </div>
      {children}
    </div>
  );
}

type MetaItem = { id: string; name: string; color?: string };

function MetaColumn({
  title,
  items,
  onCreate,
  onUpdate,
  onDelete,
}: {
  title: string;
  items: MetaItem[];
  onCreate: (input: { name: string; color?: string }) => void;
  onUpdate: (id: string, patch: { name?: string; color?: string }) => void;
  onDelete: (id: string) => void;
}) {
  const [newName, setNewName] = useState('');
  const [newColor, setNewColor] = useState('#6366f1');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editName, setEditName] = useState('');

  const add = () => {
    const name = newName.trim();
    if (!name) return;
    onCreate({ name, color: newColor });
    setNewName('');
  };

  return (
    <div className="space-y-2 rounded-md border p-3">
      <div className="flex items-center justify-between">
        <h3 className="text-xs font-semibold uppercase text-muted-foreground">{title}</h3>
        <Badge variant="secondary" className="text-[10px]">{items.length}</Badge>
      </div>
      <div className="flex items-center gap-2">
        <Input
          value={newName}
          onChange={(e) => setNewName(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              add();
            }
          }}
          placeholder={`Add ${title.slice(0, -1).toLowerCase()}…`}
          className="h-8 text-sm"
        />
        <input
          type="color"
          value={newColor}
          onChange={(e) => setNewColor(e.target.value)}
          className="h-8 w-8 shrink-0 cursor-pointer rounded border bg-background"
          aria-label="Color"
        />
        <Button size="icon" variant="outline" className="h-8 w-8 shrink-0" onClick={add} aria-label={`Add ${title.slice(0, -1).toLowerCase()}`}>
          <Plus className="h-4 w-4" />
        </Button>
      </div>
      <Separator />
      <div className="space-y-1.5">
        {items.length === 0 ? (
          <p className="py-2 text-center text-xs text-muted-foreground">No {title.toLowerCase()} yet.</p>
        ) : (
          items.map((item) => (
            <div key={item.id} className="flex items-center gap-2">
              <input
                type="color"
                value={item.color ?? '#6366f1'}
                onChange={(e) => onUpdate(item.id, { color: e.target.value })}
                className="h-6 w-6 shrink-0 cursor-pointer rounded border bg-background"
                aria-label={`${item.name} color`}
              />
              {editingId === item.id ? (
                <Input
                  value={editName}
                  autoFocus
                  onChange={(e) => setEditName(e.target.value)}
                  onBlur={() => {
                    const name = editName.trim();
                    if (name) onUpdate(item.id, { name });
                    setEditingId(null);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      const name = editName.trim();
                      if (name) onUpdate(item.id, { name });
                      setEditingId(null);
                    } else if (e.key === 'Escape') {
                      setEditingId(null);
                    }
                  }}
                  className="h-7 flex-1 text-sm"
                />
              ) : (
                <button
                  type="button"
                  className="flex-1 truncate text-left text-sm hover:text-primary"
                  onClick={() => {
                    setEditingId(item.id);
                    setEditName(item.name);
                  }}
                >
                  {item.name}
                </button>
              )}
              <Button
                size="icon"
                variant="ghost"
                className="h-7 w-7 shrink-0 text-destructive"
                onClick={() => onDelete(item.id)}
                aria-label={`Delete ${item.name}`}
              >
                <Trash2 className="h-3.5 w-3.5" />
              </Button>
            </div>
          ))
        )}
      </div>
    </div>
  );
}
