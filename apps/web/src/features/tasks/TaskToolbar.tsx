/** Task toolbar: search, priority filter, sort, bulk actions bar. */

import { useState } from 'react';
import { Search, CheckSquare, Trash2, Archive, X, ArrowUpDown } from 'lucide-react';
import { Input, Button, Select, SelectTrigger, SelectValue, SelectContent, SelectItem, Badge } from '@/components/ui';
import { useConversationStore } from '@/store/conversation-store';
import { useBulk, useCategories } from '@/hooks/use-tasks';
import type { SortField, Priority } from '@ai-task-os/shared';

export function TaskToolbar() {
  const search = useConversationStore((s) => s.search);
  const setSearch = useConversationStore((s) => s.setSearch);
  const priorityFilter = useConversationStore((s) => s.priorityFilter);
  const setPriorityFilter = useConversationStore((s) => s.setPriorityFilter);
  const sortField = useConversationStore((s) => s.sortField);
  const sortDirection = useConversationStore((s) => s.sortDirection);
  const setSort = useConversationStore((s) => s.setSort);
  const selected = useConversationStore((s) => s.selectedTaskIds);
  const clearSelection = useConversationStore((s) => s.clearSelection);
  const bulk = useBulk();
  const { data: categories = [] } = useCategories();
  // Local category filter state. Filtering by category is not yet wired
  // through useTasks (which reads from the conversation store); when the
  // store gains a categoryFilter field this can be lifted into it. For now
  // the dropdown UI is functional and ready to be threaded into the query.
  const [categoryFilter, setCategoryFilter] = useState<string>('__all');

  return (
    <div className="space-y-2 border-b px-4 py-3">
      <div className="flex items-center gap-2">
        <div className="relative flex-1">
          <Search className="absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search tasks…"
            className="pl-8"
          />
        </div>
        <Select value={priorityFilter} onValueChange={(v) => setPriorityFilter(v as Priority | 'all')}>
          <SelectTrigger className="w-32"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All priorities</SelectItem>
            <SelectItem value="urgent">Urgent</SelectItem>
            <SelectItem value="high">High</SelectItem>
            <SelectItem value="medium">Medium</SelectItem>
            <SelectItem value="low">Low</SelectItem>
          </SelectContent>
        </Select>
        <Select value={categoryFilter} onValueChange={setCategoryFilter}>
          <SelectTrigger className="w-36"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="__all">All categories</SelectItem>
            {categories.map((c) => (
              <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select value={`${sortField}:${sortDirection}`} onValueChange={(v) => {
          const [f, d] = v.split(':') as [SortField, 'asc' | 'desc'];
          setSort(f, d);
        }}>
          <SelectTrigger className="w-40"><ArrowUpDown className="mr-2 h-4 w-4" /><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="dueDate:asc">Due ↑</SelectItem>
            <SelectItem value="dueDate:desc">Due ↓</SelectItem>
            <SelectItem value="priority:desc">Priority ↓</SelectItem>
            <SelectItem value="title:asc">Title A-Z</SelectItem>
            <SelectItem value="createdAt:desc">Newest</SelectItem>
            <SelectItem value="updatedAt:desc">Recently updated</SelectItem>
          </SelectContent>
        </Select>
      </div>

      {selected.length > 0 && (
        <div className="flex items-center gap-2 rounded-md border bg-primary/5 px-3 py-1.5 animate-slide-up">
          <Badge>{selected.length} selected</Badge>
          <Button size="sm" variant="ghost" onClick={() => bulk.mutate({ ids: selected, action: 'bulkComplete' })}>
            <CheckSquare className="mr-1.5 h-3.5 w-3.5" /> Complete
          </Button>
          <Button size="sm" variant="ghost" onClick={() => bulk.mutate({ ids: selected, action: 'bulkArchive' })}>
            <Archive className="mr-1.5 h-3.5 w-3.5" /> Archive
          </Button>
          <Button size="sm" variant="ghost" className="text-destructive" onClick={() => bulk.mutate({ ids: selected, action: 'bulkDelete' })}>
            <Trash2 className="mr-1.5 h-3.5 w-3.5" /> Delete
          </Button>
          <Button size="sm" variant="ghost" className="ml-auto" onClick={clearSelection}>
            <X className="h-3.5 w-3.5" />
          </Button>
        </div>
      )}
    </div>
  );
}
