import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Loader2, TriangleAlert } from 'lucide-react';
import { toast } from 'sonner';
import { CARE_STATUS_LABELS, CLIENT_NAME_MAX, type ClientCreate, type ClientCreateResult, type ClientTemplates } from '@vitalhis/shared';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { CLIENTS_HELP } from '@/components/clients-help';
import { HelpTarget } from '@/components/help/help-target';
import { api } from '@/lib/api';

/** Add a client: their name and a template. Clockify makes the project; the profile opens after. */
export function ClientAddDialog({ onClose, onAdded }: { onClose: () => void; onAdded: (id: string) => void }) {
  const [name, setName] = useState('');
  const [picked, setPicked] = useState('');
  const queryClient = useQueryClient();
  const templates = useQuery({ queryKey: ['clients', 'templates'], queryFn: () => api<ClientTemplates>('/clients/templates') });
  const list = templates.data?.templates ?? [];
  const template = picked || (list.length === 1 ? list[0]!.id : '');
  const add = useMutation({
    mutationFn: (body: ClientCreate) => api<ClientCreateResult>('/clients', { method: 'POST', body }),
    onSuccess: (result) => {
      if (!result.created) return;
      void queryClient.invalidateQueries({ queryKey: ['clients'] });
      toast.success('Client added');
      onAdded(result.client.id);
    },
  });
  const similar = add.data && !add.data.created ? add.data.similar : [];
  const ready = name.trim().length >= 2 && !!template;
  return (
    <Dialog open onOpenChange={(o) => !o && !add.isPending && onClose()}>
      <DialogContent className="sm:max-w-md">
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (ready && !add.isPending) add.mutate({ name, priceGroupId: template, confirmSimilar: similar.length > 0 });
          }}
        >
          <DialogHeader>
            <DialogTitle>Add client</DialogTitle>
            <DialogDescription>They’re added in Clockify too, with the template’s services and prices.</DialogDescription>
          </DialogHeader>

          <div className="space-y-2">
            <Label htmlFor="add-client-name">
              <HelpTarget help={CLIENTS_HELP.addName}>Name</HelpTarget>
            </Label>
            <Input
              id="add-client-name"
              value={name}
              maxLength={CLIENT_NAME_MAX}
              placeholder="First and last name (initials)"
              autoComplete="off"
              autoFocus
              disabled={add.isPending}
              onChange={(e) => {
                setName(e.target.value);
                add.reset();
              }}
            />
          </div>

          <div className="space-y-2">
            <Label htmlFor="add-client-template">
              <HelpTarget help={CLIENTS_HELP.addTemplate}>Template</HelpTarget>
            </Label>
            <Select value={template} onValueChange={setPicked} disabled={!list.length || add.isPending}>
              <SelectTrigger id="add-client-template" className="w-full">
                <SelectValue placeholder={templates.isPending ? 'Loading…' : 'Pick a template'} />
              </SelectTrigger>
              <SelectContent>
                {list.map((t) => (
                  <SelectItem key={t.id} value={t.id}>
                    {t.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {templates.isError && (
              <p className="text-sm text-destructive" role="alert">
                Couldn’t load the templates.{' '}
                <Button type="button" variant="link" size="sm" className="h-auto p-0" onClick={() => void templates.refetch()}>
                  Try again
                </Button>
              </p>
            )}
            {templates.isSuccess && !list.length && (
              <p className="text-sm text-muted-foreground">No templates yet. In Clockify, name a project “Project Template - …” and mark it as a template; it shows here after the next sync.</p>
            )}
          </div>

          {similar.length > 0 && (
            <Alert>
              <TriangleAlert aria-hidden="true" />
              <AlertTitle>There’s already a client with almost the same name</AlertTitle>
              <AlertDescription>
                <ul className="list-disc pl-4">
                  {similar.map((c) => (
                    <li key={c.id}>
                      {c.name} · {c.archived ? 'Archived' : CARE_STATUS_LABELS[c.careStatus]}
                    </li>
                  ))}
                </ul>
                <p>Add this one only if it’s a different child.</p>
              </AlertDescription>
            </Alert>
          )}
          {add.isError && (
            <Alert variant="destructive">
              <AlertDescription>{add.error.message}</AlertDescription>
            </Alert>
          )}

          <DialogFooter>
            <Button type="button" variant="outline" disabled={add.isPending} onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={!ready || add.isPending}>
              {add.isPending && <Loader2 className="animate-spin" aria-hidden="true" />}
              {similar.length ? 'Add anyway' : 'Add client'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
