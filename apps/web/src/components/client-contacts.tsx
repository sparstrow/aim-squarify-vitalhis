import { useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Copy, Loader2, Mail, Pencil, Phone, Plus, Trash2, UsersRound } from 'lucide-react';
import { toast } from 'sonner';
import {
  CONTACT_EMAIL_MAX,
  CONTACT_NAME_MAX,
  CONTACT_PHONE_MAX,
  CONTACT_RELATIONSHIP_MAX,
  CONTACT_RELATIONSHIPS,
  clientContactInputSchema,
  type ClientContact,
  type ClientContactInput,
  type ClientContactsResponse,
} from '@vitalhis/shared';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import { ErrorState } from '@/components/states';
import { HelpTarget } from '@/components/help/help-target';
import { CLIENTS_HELP } from '@/components/clients-help';
import { api } from '@/lib/api';
import { cn } from '@/lib/utils';
import { useCan } from '@/lib/session';

/**
 * Parents and contacts of a client: who the clinic writes to (name, relationship, email, phone). Shown in the
 * client pane and, `compact`, under All details on their profile (on phones, its Details tab); the first one is in the profile's top row too (`MainContact`). Seeing them needs clients.read; changing them, clients.edit.
 * The Clients search matches their names and emails.
 */

const contactsKey = (clientId: string) => ['client-contacts', clientId] as const;

export function ClientContactsSection({ clientId, clientName, compact }: { clientId: string; clientName: string; compact?: boolean }) {
  const canEdit = useCan('clients.edit');
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<ClientContact | null>(null);
  const [removing, setRemoving] = useState<ClientContact | null>(null);
  const list = useQuery({ queryKey: contactsKey(clientId), queryFn: () => api<ClientContactsResponse>(`/clients/${clientId}/contacts`) });

  const copy = (value: string, what: 'email' | 'phone number') =>
    void navigator.clipboard.writeText(value).then(
      () => toast.success(what === 'email' ? 'Email copied' : 'Phone number copied'),
      () => toast.error(`Couldn’t copy. Select the ${what} and copy it instead.`),
    );

  return (
    <section aria-labelledby={`contacts-${clientId}`} className={compact ? 'space-y-1' : 'space-y-2'}>
      <div className={cn('flex items-center justify-between gap-2', compact && 'md:justify-start md:gap-3')}>
        <h3 id={`contacts-${clientId}`} className={compact ? 'text-[10.5px] font-semibold tracking-wider text-muted-foreground uppercase' : 'text-sm font-medium'}>
          <HelpTarget help={CLIENTS_HELP.contacts}>Parents and contacts</HelpTarget>
        </h3>
        {canEdit && list.data && (
          <Button variant="link" size="sm" className={cn('h-auto gap-1 p-0', compact && 'text-xs max-md:-my-2')} data-fill={list.data.contacts.some((x) => !x.email) ? undefined : 'contact'} onClick={() => setAdding(true)}>
            <Plus className="size-3" aria-hidden="true" />
            Add
          </Button>
        )}
      </div>
      {list.isError ? (
        <ErrorState message={list.error.message} onRetry={() => void list.refetch()} />
      ) : !list.data ? (
        <Skeleton className="h-10 w-full" />
      ) : !list.data.contacts.length ? (
        <p className="text-sm text-muted-foreground">
          None yet.{canEdit && !compact ? ' Add the parents or guardians the clinic writes to, so an email from them finds this client.' : ''}
        </p>
      ) : (
        <ul className={compact ? 'flex flex-wrap gap-x-6 gap-y-2 text-sm max-md:flex-col max-md:gap-y-1.5' : 'divide-y rounded-md border text-sm'} aria-label="Parents and contacts">
          {list.data.contacts.map((c) => (
            <li key={c.id} className={cn('flex items-start', compact ? 'max-w-full min-w-0 max-md:items-center md:gap-2' : 'gap-2 px-3 py-2')}>
              {!compact && <UsersRound className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />}
              {/* In the header card the buttons sit beside the details, not at the far edge of the column. */}
              <div className={cn('min-w-0 flex-1', compact && 'md:flex-initial')}>
                <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                  <span className="min-w-0 truncate font-medium">{c.name}</span>
                  {c.relationship && (
                    <Badge variant="secondary" className="shrink-0 font-normal">
                      {c.relationship}
                    </Badge>
                  )}
                </div>
                {c.email ? (
                  <div className={cn('flex items-center gap-1', !compact && 'mt-0.5')}>
                    <a href={`mailto:${c.email}`} className="min-w-0 truncate text-xs text-primary underline-offset-2 hover:underline">
                      {c.email}
                    </a>
                    <Button variant="ghost" size="icon" className={cn('size-6 shrink-0 text-muted-foreground', compact && 'max-md:-my-1.5')} onClick={() => copy(c.email!, 'email')} aria-label={`Copy ${c.name}’s email`} title="Copy email">
                      <Copy className="size-3" aria-hidden="true" />
                    </Button>
                  </div>
                ) : (
                  <p className="mt-0.5 text-xs italic text-muted-foreground/70">No email</p>
                )}
                {c.phone && (
                  <div className={cn('flex items-center gap-1', !compact && 'mt-0.5')}>
                    <a href={telHref(c.phone)} className="min-w-0 truncate text-xs text-primary underline-offset-2 hover:underline">
                      {c.phone}
                    </a>
                    <Button variant="ghost" size="icon" className={cn('size-6 shrink-0 text-muted-foreground', compact && 'max-md:-my-1.5')} onClick={() => copy(c.phone!, 'phone number')} aria-label={`Copy ${c.name}’s phone number`} title="Copy phone number">
                      <Copy className="size-3" aria-hidden="true" />
                    </Button>
                  </div>
                )}
              </div>
              {canEdit && (
                <div className={cn('flex shrink-0 items-center', compact && 'max-md:-mr-1')}>
                  <Button variant="ghost" size="icon" className="size-7" data-fill={c.email ? undefined : 'contact'} onClick={() => setEditing(c)} aria-label={`Edit ${c.name}`}>
                    <Pencil className="size-3.5" aria-hidden="true" />
                  </Button>
                  <Button variant="ghost" size="icon" className="size-7" onClick={() => setRemoving(c)} aria-label={`Remove ${c.name}`}>
                    <Trash2 className="size-3.5" aria-hidden="true" />
                  </Button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      {adding && <ContactDialog clientId={clientId} clientName={clientName} onClose={() => setAdding(false)} />}
      {editing && <ContactDialog clientId={clientId} clientName={clientName} editing={editing} onClose={() => setEditing(null)} />}
      {removing && <RemoveContactDialog clientId={clientId} contact={removing} onClose={() => setRemoving(null)} />}
    </section>
  );
}

const telHref = (phone: string) => `tel:${phone.replace(/(x|ext).*$/i, '').replace(/[^+0-9]/g, '')}`;

/** The first contact in the profile's top row, to call or write to; the rest are under All details (`onMore`). */
export function MainContact({ clientId, onMore, short }: { clientId: string; onMore: () => void; /** Little room: the first name only. */ short?: boolean }) {
  const list = useQuery({ queryKey: contactsKey(clientId), queryFn: () => api<ClientContactsResponse>(`/clients/${clientId}/contacts`) });
  if (list.isError) return null;
  if (!list.data) return <Skeleton className="h-4 w-32" />;
  const [first, ...more] = list.data.contacts;
  if (!first)
    return (
      <Button variant="link" size="sm" className="h-auto p-0 font-normal text-muted-foreground" onClick={onMore}>
        No contacts yet
      </Button>
    );
  return (
    <>
      <span className="min-w-0 truncate font-medium" title={[first.name, first.relationship].filter(Boolean).join(', ')}>
        {short ? first.name.split(/\s+/)[0] : first.name}
      </span>
      {!short && first.relationship && <span className="text-muted-foreground">{first.relationship}</span>}
      {first.phone && (
        <Button asChild variant="ghost" size="icon" className="size-7 shrink-0 text-muted-foreground">
          <a href={telHref(first.phone)} aria-label={`Call ${first.name}`} title={`Call ${first.phone}`}>
            <Phone className="size-3.5" aria-hidden="true" />
          </a>
        </Button>
      )}
      {first.email && (
        <Button asChild variant="ghost" size="icon" className="-ml-1.5 size-7 shrink-0 text-muted-foreground">
          <a href={`mailto:${first.email}`} aria-label={`Email ${first.name}`} title={`Email ${first.email}`}>
            <Mail className="size-3.5" aria-hidden="true" />
          </a>
        </Button>
      )}
      {more.length > 0 && (
        <Button variant="link" size="sm" className="h-auto p-0 font-normal" onClick={onMore} aria-label={`${more.length} more ${more.length === 1 ? 'contact' : 'contacts'}`} title={more.map((c) => c.name).join(', ')}>
          +{more.length}
        </Button>
      )}
    </>
  );
}

/** After a change: the list, and the Clients search (it matches contacts). */
function useSaved(clientId: string) {
  const queryClient = useQueryClient();
  return (next: ClientContactsResponse) => {
    queryClient.setQueryData(contactsKey(clientId), next);
    void queryClient.invalidateQueries({ queryKey: ['clients'] });
  };
}

function ContactDialog({ clientId, clientName, editing, onClose }: { clientId: string; clientName: string; editing?: ClientContact; onClose: () => void }) {
  const saved = useSaved(clientId);
  const [name, setName] = useState(editing?.name ?? '');
  const [relationship, setRelationship] = useState(editing?.relationship ?? '');
  const [email, setEmail] = useState(editing?.email ?? '');
  const [phone, setPhone] = useState(editing?.phone ?? '');
  const body: ClientContactInput = { name, relationship: relationship || null, email: email || null, phone: phone || null };
  const check = clientContactInputSchema.safeParse(body);
  const emailBad = !!email.trim() && !check.success && check.error.issues.some((i) => i.path[0] === 'email');
  const phoneBad = !!phone.trim() && !check.success && check.error.issues.some((i) => i.path[0] === 'phone');
  const save = useMutation({
    mutationFn: () =>
      api<ClientContactsResponse>(editing ? `/clients/${clientId}/contacts/${editing.id}` : `/clients/${clientId}/contacts`, {
        method: editing ? 'PUT' : 'POST',
        body,
      }),
    onSuccess: (next) => {
      saved(next);
      toast.success(editing ? 'Contact saved' : 'Contact added');
      onClose();
    },
    onError: (e: Error) => toast.error(e.message),
  });
  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (check.success && !save.isPending) save.mutate();
  };
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{editing ? 'Edit contact' : 'Add a parent or contact'}</DialogTitle>
          <DialogDescription>For {clientName}. The Clients search finds this client by their name or email.</DialogDescription>
        </DialogHeader>
        <form onSubmit={onSubmit} className="space-y-4" noValidate>
          <div className="space-y-2">
            <Label htmlFor="contact-name">Name</Label>
            <Input id="contact-name" autoComplete="off" maxLength={CONTACT_NAME_MAX} value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Maria Lopez" autoFocus />
          </div>
          <div className="space-y-2">
            <Label htmlFor="contact-relationship">
              <HelpTarget help={CLIENTS_HELP.contactRelationship}>Relationship (optional)</HelpTarget>
            </Label>
            <Input
              id="contact-relationship"
              list="contact-relationships"
              autoComplete="off"
              maxLength={CONTACT_RELATIONSHIP_MAX}
              value={relationship}
              onChange={(e) => setRelationship(e.target.value)}
              placeholder="e.g. Mother"
            />
            <datalist id="contact-relationships">
              {CONTACT_RELATIONSHIPS.map((r) => (
                <option key={r} value={r} />
              ))}
            </datalist>
          </div>
          <div className="space-y-2">
            <Label htmlFor="contact-email">Email (optional)</Label>
            <div className="relative">
              <Mail className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
              <Input
                id="contact-email"
                type="email"
                autoComplete="off"
                maxLength={CONTACT_EMAIL_MAX}
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="name@example.com"
                className="pl-8"
                aria-invalid={emailBad}
                aria-describedby="contact-email-hint"
              />
            </div>
            <p id="contact-email-hint" className={emailBad ? 'text-xs text-destructive' : 'text-xs text-muted-foreground'}>
              {emailBad ? 'Enter a valid email address.' : 'The address they write from, so searching it finds this client.'}
            </p>
          </div>
          <div className="space-y-2">
            <Label htmlFor="contact-phone">Phone number (optional)</Label>
            <div className="relative">
              <Phone className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
              <Input
                id="contact-phone"
                type="tel"
                autoComplete="off"
                maxLength={CONTACT_PHONE_MAX}
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="(555) 123-4567"
                className="pl-8"
                aria-invalid={phoneBad}
                aria-describedby={phoneBad ? 'contact-phone-error' : undefined}
              />
            </div>
            {phoneBad && (
              <p id="contact-phone-error" className="text-xs text-destructive">
                Enter a valid phone number.
              </p>
            )}
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={!check.success || save.isPending}>
              {save.isPending && <Loader2 className="animate-spin" aria-hidden="true" />}
              {editing ? 'Save' : 'Add contact'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function RemoveContactDialog({ clientId, contact, onClose }: { clientId: string; contact: ClientContact; onClose: () => void }) {
  const saved = useSaved(clientId);
  const remove = useMutation({
    mutationFn: () => api<ClientContactsResponse>(`/clients/${clientId}/contacts/${contact.id}`, { method: 'DELETE' }),
    onSuccess: (next) => {
      saved(next);
      toast.success('Contact removed');
      onClose();
    },
    onError: (e: Error) => toast.error(e.message),
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>Remove {contact.name}?</DialogTitle>
          <DialogDescription>They’re taken off this client, and the Clients search stops finding the client by their name or email.</DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="destructive" onClick={() => remove.mutate()} disabled={remove.isPending}>
            {remove.isPending && <Loader2 className="animate-spin" aria-hidden="true" />}
            Remove
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
