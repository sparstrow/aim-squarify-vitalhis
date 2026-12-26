import { useRef, useState, type FormEvent } from 'react';
import { Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { HelpTarget } from '@/components/help/help-target';
import { USERS_HELP } from '@/components/users/help';
import { useChangeOwnName } from '@/lib/session';

/** Change your own name, from the account menu. */
export function OwnNameDialog({ current, onClose }: { current: string; onClose: () => void }) {
  const [name, setName] = useState(current);
  const input = useRef<HTMLInputElement>(null);
  const save = useChangeOwnName(() => {
    toast.success('Your name was changed');
    onClose();
  });
  const next = name.trim();
  const canSave = next.length > 0 && next !== current && !save.isPending;
  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (canSave) save.mutate(next);
  };
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        className="sm:max-w-sm"
        // Start in the name box, not on the help button before it.
        onOpenAutoFocus={(e) => {
          e.preventDefault();
          input.current?.select();
        }}
      >
        <form onSubmit={onSubmit} className="min-w-0 space-y-4" noValidate>
          <DialogHeader>
            <DialogTitle>Change your name</DialogTitle>
            <DialogDescription>Your email and what you can see and change stay the same.</DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            <Label htmlFor="own-name">
              <HelpTarget help={USERS_HELP.ownName}>Name</HelpTarget>
            </Label>
            <Input ref={input} id="own-name" autoComplete="name" maxLength={200} value={name} onChange={(e) => setName(e.target.value)} />
          </div>
          {save.error && (
            <p role="alert" className="text-sm text-destructive">
              {save.error.message}
            </p>
          )}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={!canSave}>
              {save.isPending && <Loader2 className="animate-spin" aria-hidden="true" />}
              Save
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
