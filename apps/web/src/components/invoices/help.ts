import type { HelpMap } from '@/components/help/types';

/** ⓘ help for the Invoices page. */
export const INVOICES_HELP = {
  page: {
    title: 'Invoices',
    body: 'The weekly billing run. VitalHIS turns a week’s billable sessions into one invoice per client and therapy, makes them as drafts in Square, and sends them when you say so.',
    note: 'Families get nothing until you press Send. The sessions themselves are never changed here.',
  },
  toInvoice: {
    title: 'Ready to invoice',
    body: 'Billable sessions of the week that aren’t on an invoice yet. Time is rounded on the invoice only, so a session keeps its real length. Click a line to see its sessions.',
    note: 'If something is wrong, fix the session on Appointments or in Clockify, then come back: the list is worked out again each time.',
  },
  review: {
    title: 'Review first',
    body: 'Billable sessions someone has to decide about: not confirmed yet, a status that doesn’t match the tag or service, or a status VitalHIS doesn’t know. Open one, press Edit and set the right status, or take off the old tag. It then moves to the right list.',
    note: 'The client’s other sessions can be invoiced meanwhile. Once decided, this one needs a second invoice if the first is already made.',
  },
  problems: {
    title: 'What to check',
    body: 'Red has to be fixed first: no price, a service that isn’t set up in Settings, or a client that isn’t linked to Square. Amber can be fine: tick the invoice yourself to accept it.',
    note: 'Free one not used: the client still has a free late cancellation that month. To use it, open the session and set its status to the free one.',
  },
  lateFees: {
    title: 'Late cancellations and no-shows',
    body: 'These sessions didn’t happen, so they’re never listed as therapy. They go on a separate invoice that calls them a fee, and the family pays the same as before. Nothing is ticked for you: choose which ones to charge.',
    note: 'Keep them off invoices a family uses for government funding. Those should only list therapy that took place.',
  },
  leftOff: {
    title: 'Not on an invoice',
    body: 'Sessions marked billable that VitalHIS left out, and why. If one should be billed, fix its status, service or billable switch. Tags only count for older sessions without a status.',
  },
  notInvoiced: {
    title: 'Clients that are never invoiced',
    body: 'Someone chose “Never invoice this client” for them, for example because they pay another way. Their sessions stay out of every week until you turn it back on.',
  },
  made: {
    title: 'Made in VitalHIS',
    body: 'This week’s invoices in Square. A draft can be checked in Square first. Send emails it to the family. Update from Square reads what was sent or paid since.',
  },
  changed: {
    title: 'Sessions changed',
    body: 'A session on this invoice was moved, changed, cancelled or deleted after the invoice was made. The invoice keeps the old hours: cancel it and make it again, or leave it.',
  },
  inSquare: {
    title: 'Already in Square',
    body: 'An invoice with the same title exists for this client, made outside VitalHIS, for example by the local invoicing app. Compare the amounts here. VitalHIS won’t make a second one.',
  },
  link: {
    title: 'Link clients to Square',
    body: 'Which Square customer gets each client’s invoices. It’s done once per client. When exactly one customer has the same name, it’s filled in for you to check.',
  },
  unpaid: {
    title: 'Drafts and unpaid',
    body: 'Invoices of every week that aren’t finished: drafts not sent, and sent ones not fully paid. Overdue means the due date has passed.',
    note: 'Only invoices made in VitalHIS are listed.',
  },
} satisfies HelpMap;
