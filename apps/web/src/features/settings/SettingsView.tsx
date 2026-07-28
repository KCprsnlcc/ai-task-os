/** SettingsView — theme, AI preferences, keyboard shortcuts, notifications. */

import { Sun, Moon, Monitor, Keyboard } from 'lucide-react';
import { Card, CardContent, Button, Switch, Separator, Select, SelectTrigger, SelectValue, SelectContent, SelectItem } from '@/components/ui';
import { useThemeStore } from '@/store/theme-store';
import { usePreferences, useUpdatePreferences } from '@/hooks/use-tasks';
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
