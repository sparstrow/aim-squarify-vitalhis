import type { QueryClient } from '@tanstack/react-query';

/** Reads every invoice list again. The week's is kept under "appointments", so it also follows changed sessions. */
export const refreshInvoices = (qc: QueryClient) => qc.invalidateQueries({ predicate: (q) => q.queryKey.includes('invoices') });
