import type { HelpMap } from '@/components/help/types';

/** ⓘ help for the Users page. */
export const USERS_HELP = {
  users: {
    title: 'Users',
    body: 'Everyone who can sign in to VitalHIS, and the role that decides what they can see and change. Add office staff here as well as therapists.',
    note: 'Only people who can manage accounts and access see this page.',
  },
  role: {
    title: 'Role',
    body: 'Decides what this person can see and change. What each role can do is set on Roles & access.',
    note: 'Only an owner can give or change the Owner role, and you can’t change your own. If you don’t see dollar values, you can’t give a role that does.',
  },
  status: {
    title: 'Status',
    body: '“Active” can sign in. “Waiting” hasn’t chosen a password yet. “Invited” was invited from a staff profile and hasn’t accepted. “Turned off” can’t sign in, but nothing is deleted.',
  },
  staff: {
    title: 'Staff profile',
    body: 'The staff member this account belongs to. Therapists see only that person’s sessions, so they need to be connected. Office staff who don’t see clients don’t.',
    note: 'Connect or change it on the Staff page, in the App account column.',
  },
} satisfies HelpMap;
