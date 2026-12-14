import { Blocks } from 'lucide-react';
import { EmptyState, PageHeader } from '@/components/states';
import { useSession } from '@/lib/session';

export function HomePage() {
  const { data } = useSession();
  const firstName = data?.user.name.split(/\s+/)[0] ?? '';
  return (
    <>
      <PageHeader title={`Welcome, ${firstName}`} tabTitle="Home" description="Aim Pediatric Therapy" />
      <EmptyState icon={<Blocks />} title="Nothing here yet">
        Modules are added one at a time. Each one will appear in the sidebar as it’s built.
      </EmptyState>
    </>
  );
}
