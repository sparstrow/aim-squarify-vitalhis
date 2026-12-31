import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import type { CustomerLinks } from '@vitalhis/shared';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Skeleton } from '@/components/ui/skeleton';
import { HelpTarget } from '@/components/help/help-target';
import { OptionalCombobox } from '@/components/programs/pickers';
import { ErrorState } from '@/components/states';
import { refreshInvoices } from '@/components/invoices/refresh';
import { api } from '@/lib/api';
import { INVOICES_HELP as HELP } from './help';

/** Picks the Square customer of each client of a week. Same-name matches are filled in, not saved until Save. */
export function LinkCustomersDialog({ week, onClose }: { week: string; onClose: () => void }) {
  const qc = useQueryClient();
  const [picked, setPicked] = useState<Record<string, string | null>>({});
  const q = useQuery({ queryKey: ['invoices', 'customers', week], queryFn: () => api<CustomerLinks>(`/invoices/customers?week=${week}`), staleTime: 0, gcTime: 0 });
  const value = (c: CustomerLinks['clients'][number]) => (c.clientId in picked ? picked[c.clientId]! : (c.customerId ?? c.suggestedId));
  const changes = q.data?.clients.filter((c) => value(c) !== c.customerId).map((c) => ({ clientId: c.clientId, customerId: value(c) })) ?? [];
  const save = useMutation({
    mutationFn: () => api('/invoices/customers', { method: 'PUT', body: { links: changes } }),
    onSuccess: async () => {
      await refreshInvoices(qc);
      toast.success(changes.length === 1 ? '1 client saved' : `${changes.length} clients saved`);
      onClose();
    },
    onError: (err) => toast.error(err.message),
  });
  // Clients without a customer first.
  const clients = [...(q.data?.clients ?? [])].sort((a, b) => Number(!!a.customerId) - Number(!!b.customerId) || a.clientName.localeCompare(b.clientName));
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="flex max-h-[85vh] flex-col sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>
            <HelpTarget help={HELP.link}>Link clients to Square</HelpTarget>
          </DialogTitle>
          <DialogDescription>Check the matches, pick the missing ones, then save. You do this once per client.</DialogDescription>
        </DialogHeader>
        <div className="-mx-1 min-h-0 flex-1 overflow-y-auto px-1">
          {q.isPending ? (
            <Skeleton className="h-48 w-full" />
          ) : q.isError ? (
            <ErrorState message={q.error.message} onRetry={() => void q.refetch()} />
          ) : clients.length === 0 ? (
            <p className="text-sm text-muted-foreground">No clients to invoice this week.</p>
          ) : (
            <ul className="divide-y">
              {clients.map((c) => {
                const v = value(c);
                const customer = q.data.customers.find((x) => x.id === v);
                return (
                  <li key={c.clientId} className="grid items-center gap-x-4 gap-y-1 py-2 sm:grid-cols-2">
                    <label htmlFor={`customer-${c.clientId}`} className="min-w-0 text-sm font-medium">
                      {c.clientName}
                      <span className="mt-0.5 flex flex-wrap gap-1">
                        {!v && <Badge variant="outline" className="border-destructive/40 font-normal text-destructive">Not linked</Badge>}
                        {v && v === c.suggestedId && <Badge variant="outline" className="border-warning/40 bg-warning/10 font-normal text-warning">Same name, not saved yet</Badge>}
                        {customer && !customer.hasEmail && <Badge variant="outline" className="border-destructive/40 font-normal text-destructive">No email in Square</Badge>}
                        {customer?.hasCard && <Badge variant="secondary" className="font-normal">Card on file</Badge>}
                      </span>
                    </label>
                    <OptionalCombobox
                      id={`customer-${c.clientId}`}
                      value={v}
                      fallbackName={v ? 'Customer no longer in Square' : null}
                      options={q.data.customers}
                      placeholder="Pick a customer"
                      searchPlaceholder="Search Square customers"
                      onChange={(id) => setPicked({ ...picked, [c.clientId]: id })}
                    />
                  </li>
                );
              })}
            </ul>
          )}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Close
          </Button>
          <Button disabled={changes.length === 0 || save.isPending} onClick={() => save.mutate()}>
            {save.isPending ? 'Saving…' : changes.length ? `Save ${changes.length}` : 'Save'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
