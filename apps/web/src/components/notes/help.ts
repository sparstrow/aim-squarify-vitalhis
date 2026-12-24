import type { HelpMap } from '@/components/help/types';

/** ⓘ help for record notes sections and the Notes page. Plain text only; never PHI. */
export const NOTES_HELP = {
  notesSection: {
    title: 'Notes',
    body: 'A running history of notes on this record, stamped with who wrote each one and when. Newest notes appear at the top.',
    note: 'Notes can’t be edited or deleted. If a note is wrong, mark it invalid with a short reason.',
  },
  invalid: {
    title: 'Invalid notes',
    body: 'Notes marked invalid stay on the record with their text crossed out, along with who marked them invalid, when and why.',
    note: 'Hidden by default so the thread stays easy to read; use Show/Hide invalid to inspect them.',
  },
  markInvalid: {
    title: 'Mark invalid',
    body: 'Crosses a note out permanently with a short reason explaining why it is wrong or no longer applies.',
    note: 'Only the note’s author or someone who manages users can mark a note invalid.',
  },
  notesPage: {
    title: 'Notes',
    body: 'Every note across the records you can read — clients, staff, locations, services and appointments — newest first. Click any row to open that record.',
    note: 'You only see notes on record types your role has access to.',
  },
  addNote: {
    title: 'Add a note',
    body: 'Write a note on any record without leaving this page: choose the type, pick the record, then type the note.',
    note: 'It also shows in the Notes section of that record, stamped with your name and the time.',
  },
  addType: {
    title: 'Type',
    body: 'What the note is about. Pick Appointment for one session only, or Client for something that applies to all of a client’s sessions.',
    note: 'Only types your role can see are listed.',
  },
  addDate: {
    title: 'Date',
    body: 'The day of the appointment. The list below shows every appointment on that day, past or upcoming.',
  },
  search: {
    title: 'Search',
    body: 'Matches words inside the note text, the record’s name, or the author’s name.',
  },
  recordType: {
    title: 'Record type',
    body: 'Limit the list to notes on clients, staff, locations, services or appointments. Only types your role can read are shown.',
  },
  status: {
    title: 'Status',
    body: 'Choose whether to show all notes, only valid notes, or only notes marked invalid.',
    options: [
      { value: 'all', label: 'All', desc: 'Both valid and invalid notes.' },
      { value: 'valid', label: 'Valid', desc: 'Current notes that have not been marked invalid.' },
      { value: 'invalid', label: 'Invalid', desc: 'Notes marked invalid, shown crossed out with their reason.' },
    ],
  },
  author: {
    title: 'Added by',
    body: 'Filter the list to notes written by one team member.',
  },
  statusColumn: {
    title: 'Status',
    body: 'Valid notes are active parts of the record’s history. Invalid notes were crossed out with a permanent reason.',
  },
  export: {
    title: 'Export notes',
    body: 'Downloads every note matching your current filters as an Excel (.xlsx) file, even when more than 200 are shown on screen.',
    note: 'Contains protected health information. Every download is recorded in the audit log against your account. Needs the “Export to Excel” permission.',
  },
} satisfies HelpMap;
