/** Tabs of a staff profile (`?tab=`). 'details' is offered on phones only; a wider screen has those facts in the header. */
export const STAFF_PROFILE_TABS = ['overview', 'details', 'schedule', 'recurring', 'availability', 'services', 'clients', 'conversations', 'timeoff', 'access'] as const;
export type StaffProfileTab = (typeof STAFF_PROFILE_TABS)[number];
