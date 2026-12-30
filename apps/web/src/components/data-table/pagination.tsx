import { ChevronLeft, ChevronRight } from 'lucide-react';
import type { ReactNode } from 'react';
import { PAGE_SIZES } from '@vitalhis/shared';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';

export type PageSize = (typeof PAGE_SIZES)[number];

/** The bar under a server-paged table: range and total, rows per page, page picker. */
export function TablePagination(props: {
  page: number;
  pageSize: PageSize;
  total: number;
  /** Singular and plural of what's listed. */
  noun: [singular: string, plural: string];
  summaryText?: string;
  /** More about everything listed (not just this page), after the range. */
  totals?: ReactNode;
  onPage: (page: number) => void;
  onPageSize: (size: PageSize) => void;
}) {
  const pages = Math.max(1, Math.ceil(props.total / props.pageSize));
  const first = props.total === 0 ? 0 : (props.page - 1) * props.pageSize + 1;
  const last = Math.min(props.page * props.pageSize, props.total);
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-t bg-card px-4 py-2 text-xs">
      <p className="text-muted-foreground tabular-nums" aria-live="polite">
        <span className="font-medium text-foreground">
          {first.toLocaleString()}–{last.toLocaleString()}
        </span>{' '}
        of {props.total.toLocaleString()} {props.noun[props.total === 1 ? 0 : 1]}
        {props.summaryText && <span className="ml-2 hidden sm:inline">· {props.summaryText}</span>}
      </p>
      {props.totals}
      <div className="ml-auto flex items-center gap-2">
        <Label htmlFor="table-page-size" className="text-xs font-normal text-muted-foreground">
          Rows per page:
        </Label>
        <Select value={String(props.pageSize)} onValueChange={(v) => props.onPageSize(Number(v) as PageSize)}>
          <SelectTrigger id="table-page-size" size="sm" className="h-7 w-18 text-xs">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {PAGE_SIZES.map((n) => (
              <SelectItem key={n} value={String(n)}>
                {n}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <div className="flex items-center gap-1.5">
        <Label htmlFor="table-page" className="sr-only">
          Page
        </Label>
        <Select value={String(props.page)} onValueChange={(v) => props.onPage(Number(v))}>
          <SelectTrigger id="table-page" size="sm" className="h-7 w-16 text-xs">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {Array.from({ length: pages }, (_, i) => (
              <SelectItem key={i} value={String(i + 1)}>
                {i + 1}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <span className="text-muted-foreground">
          of {pages} {pages === 1 ? 'page' : 'pages'}
        </span>
        <Button
          variant="ghost"
          size="icon"
          className="size-7"
          onClick={() => props.onPage(props.page - 1)}
          disabled={props.page <= 1}
          aria-label="Previous page"
          title="Previous page (Alt+←)"
        >
          <ChevronLeft className="size-4" />
        </Button>
        <Button
          variant="ghost"
          size="icon"
          className="size-7"
          onClick={() => props.onPage(props.page + 1)}
          disabled={props.page >= pages}
          aria-label="Next page"
          title="Next page (Alt+→)"
        >
          <ChevronRight className="size-4" />
        </Button>
      </div>
    </div>
  );
}
