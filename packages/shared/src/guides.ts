import type { Guide } from './guide-types.ts';

/**
 * Knowledge center guides. Each new feature adds one (or updates one), with a screenshot beside
 * each step where it helps. Screenshots come from the demo clinic only (apps/api/src/demo, made-up
 * people), taken at an 800px-wide view so they stay sharp. Images live in public/knowledge/.
 */
export const GUIDES: Guide[] = [
  {
    id: 'client-profile',
    area: 'Clients',
    title: 'Find your way around a client’s profile',
    summary:
      'A client’s profile has one row on top and a row of tabs. The top row says who they are and, in chips, what is switched on for them; All details has the rest. Overview has a Summary in plain English, what needs fixing beside it, and the notes, Schedule the calendar with all their sessions, then Goals and Services, Recurring sessions, Availability, Time off and Proposal for planning, Preferences for the flags and who to avoid, and Billing for what they pay.',
    who: 'Anyone who can read clients (some tabs need more access)',
    needs: 'clients.read',
    steps: [
      {
        text: 'Open Clients. On a computer it’s a list, with each client’s status, missing information, services and next and last session. The bar above has the tabs, search, Filter, Advanced, Group by, Display (columns and row height), Views and Export. Cards, on the same bar, shows a card for each client instead; on a phone you start with the cards.',
        shot: { src: 'clients-list.png', caption: 'The client list, with all its tools above.' },
      },
      {
        text: 'In the list, double-click a row to open the client’s profile, or click it and choose View profile. With Cards, tap the card. The top row has their status (click it to change it), age, next and last session, and their first contact, with buttons to call or email them. Chips beside the name show what is switched on: Notice first, Keeps a therapist, Dyad, siblings. Click one to jump to the Flags card on the Preferences tab.',
        shot: { src: 'profile-header.png', caption: 'The top row, and the tabs.' },
      },
      {
        text: 'Click All details, on the right, for everything else: gender, date of birth, start date, last day, services, and all parents and contacts. The pencils change a date, and Add puts in another contact. Click anywhere else to close it.',
        shot: { src: 'profile-all-details.png', caption: 'All details, open.' },
      },
      {
        text: 'Overview starts with the Summary: the profile in a few sentences. What needs a look comes first. Click a line to open the tab it comes from. An amber button beside the title appears when there are recurring sessions to check or a service to review: click it to go there. Beside the Summary (under it on a phone or a narrow window) are Upcoming appointment warnings and Missing information, which says where each item is filled in; click one to go and add it. Notes and Conversations are under the Summary, a line each on small screens: click the line to open it. If a service’s only therapist has left, a red issue shows above it all.',
        shot: { src: 'profile-overview.png', caption: 'The Overview tab: the Summary, and what to fix beside it.' },
      },
      {
        text: 'Goals and Services has a block per discipline: its weekly goal on the left, and on the right a row per service with its location, its therapists (with Only them), whether it needs a therapist assistant, and its hours each week from the recurring sessions. Add goal starts a discipline, and Add in its block adds a service of it. The pencils change the goal or the service. The … menu on a service has Pause, End and Remove.',
        shot: { src: 'profile-plan.png', caption: 'The Goals and Services tab.' },
      },
      {
        text: 'Recurring sessions has the sessions they have every week. Calendar shows them as a usual week, with no dates, and List one under the other with what to check written out. Add puts in a new one. The amber number on the tab is how many need checking.',
        shot: { src: 'recurring-client-week.png', caption: 'The Recurring sessions tab, as a calendar.' },
      },
      {
        text: 'Past recurring sessions, with no date left before they end, are hidden so the list stays short. In List, switch on Show past to see them under the current ones: grey, with a dashed outline and marked Past. The number is how many there are.',
        shot: { src: 'profile-past-recurring.png', caption: 'Show past switched on.' },
      },
      {
        text: 'Availability is where you enter the weekly times the client can come, and Time off the days the family is away. Preferences holds the Flags card and the therapists to avoid. Proposal is the schedule offered to a new family.',
        shot: { src: 'profile-preferences.png', caption: 'The Preferences tab: the Flags card and therapists to avoid.' },
      },
      {
        text: 'Billing shows the price group, if you have billing access. Schedule is the client’s calendar by day, week, month or agenda.',
        shot: { src: 'profile-billing.png', caption: 'The Billing tab.' },
      },
      {
        text: 'To go to another client, click the client’s name in the bar at the top and search. Clients are grouped by status. Picking one opens their profile here, on the tab you are on. The icon beside a name opens that profile in a new browser tab instead. On a phone, use the arrows button beside the name.',
        shot: { src: 'client-profile-switcher.png', caption: 'Switching to another client.' },
      },
      {
        text: 'To go through clients one by one, use Prev and Next in the bar at the top. The next client opens on the tab you are on, so from one client’s Schedule you land on the next one’s Schedule, in the same week. The order is the Clients list you came from: filter or sort it first to go through only those clients. It also works when you open the profile in a new tab with the icon beside the name, and it keeps that order while you fill things in. Staff profiles have the same buttons.',
        shot: { src: 'profile-pager.png', caption: 'Prev and Next in the top bar, with the Schedule tab open.' },
      },
    ],
    situations: [
      { when: 'You can’t plan schedules', shows: 'No Goals and Services, Recurring sessions, Availability, Time off or Proposal tabs. The services are on a Services tab instead.' },
      { when: 'You don’t have billing access', shows: 'No Billing tab.' },
      { when: 'Nothing needs a look and nothing is missing', shows: 'The Summary says “Nothing right now” under Needs a look, and there is no Missing information card.' },
      { when: 'You are on the first or last client of the list', shows: 'Prev or Next is greyed out.' },
      { when: 'You opened the profile from another page, or reloaded it', shows: 'Prev and Next go through active clients by name, or all clients if this one isn’t active.' },
      { when: 'You press Prev or Next before saving something', shows: 'The next client opens and what you typed is not kept. Save first.' },
      { when: 'The window is narrow, or many flags are on', shows: 'The top row leaves out the last session, the contact or the age. They are always under All details.' },
      { when: 'On a phone', shows: 'The top has the name, status and flags. Everything under All details is on a Details tab instead. Prev and Next are arrows beside the name. The tab bar stays at the top as you scroll.' },
    ],
  },
  {
    id: 'client-missing-info',
    area: 'Clients',
    title: 'Find what’s missing on clients and fill it in',
    summary:
      'Scheduling works better the more it knows about a client. The Clients table shows what is filled in, what says “Not set”, and how much is missing for each client. Open a client and Overview lists what’s missing; click an item to go straight to where it’s filled in.',
    who: 'Anyone who can read clients. Filling things in needs “Edit clients”; therapists for services, weekly goals, recurring sessions, availability and service locations need schedule planning access.',
    needs: 'clients.read',
    steps: [
      {
        text: 'Open Clients (choose List if you see cards). Missing info shows how many things are missing for each client, and which. Point at it to see them all. Click the column title to put the clients with the most missing first. In Cards, each card says how many are missing.',
        shot: { src: 'missing-column.png', caption: 'The Missing info column.' },
      },
      {
        text: 'Scroll right for Dyad, Weekly goal and Recurring sessions. Anything not filled in says “Not set”. Gender, Start date, Client availability and Session days can be switched on under Display.',
        shot: { src: 'missing-values.png', caption: 'Dyad, weekly goal and recurring sessions, or “Not set”.' },
      },
      {
        text: 'To work through one thing at a time, click Filter, choose Missing info and tick it, for example Weekly goal. The number beside each is how many clients miss it. Dyad, Weekly goal and the others are filters of their own too, with “Not set” as a choice.',
        shot: { src: 'missing-filter.png', caption: 'Only the clients with no weekly goal.' },
      },
      {
        text: 'Double-click a client. On Overview, Missing information lists each thing and the tab where it’s filled in. Point at one to read why it matters; on a phone that’s written under it.',
        shot: { src: 'missing-overview.png', caption: 'Missing information on the Overview tab.' },
      },
      {
        text: 'Click an item. The right tab opens, with the pop-up to add it or the field outlined. Fill it in and save. Back on Overview, it’s gone from the list. Use Next at the top for the next client in your filtered list.',
        shot: { src: 'missing-fill.png', caption: 'Clicking Dyad opens Preferences with the field outlined.' },
      },
    ],
    situations: [
      { when: 'Nothing is missing', shows: '“Nothing missing” in the table, and no Missing information card on Overview.' },
      { when: 'The client stopped service or is archived in Clockify', shows: 'A dash. Nobody is scheduling them, so nothing counts as missing.' },
      { when: 'The client has already had a session', shows: 'Start date isn’t asked for. It only matters before the first one.' },
      { when: 'A weekly goal, recurring session or availability has ended', shows: 'It counts as missing again. One that starts later counts as filled in.' },
      { when: 'A parent is saved without an email', shows: 'Parent email is missing. Clicking it opens that parent to add the address.' },
      { when: 'The client has no services', shows: 'Weekly goal and Recurring sessions say “Add a service first.”' },
      { when: 'A service they take at the clinic has no location', shows: 'Service location is missing. Clicking it opens that service to pick one, or No fixed location.' },
      { when: 'A service they take has no therapist picked', shows: '“Therapist for a service” is missing. Clicking it opens that service to pick one. The Summary names each service.' },
      { when: 'A recurring session has no location or no room', shows: '“Recurring session location” or “Recurring session room” is missing. Clicking it opens that session. Its card says “No location yet” or “No room yet”, and the Summary says how many.' },
      { when: 'The session is in-home, online, in the community or at school, or its location has no rooms', shows: 'No room is asked for. Sessions away from the clinic aren’t asked for a location either.' },
      { when: 'The only therapist for a service has left', shows: '“Replacement therapist” is missing, and Overview shows a red issue at the top with Choose who takes over.' },
      { when: 'You can’t plan schedules', shows: 'No Weekly goal, Recurring sessions or Client availability columns. Those, therapists for services and recurring session places aren’t in the list of what’s missing.' },
      { when: 'You open a saved view made before these columns', shows: 'Only the columns saved in it. Tick the new ones under Display and save the view again.' },
    ],
  },
  {
    id: 'client-contacts',
    area: 'Clients',
    title: 'See and add parents’ emails, and find a client from one',
    summary:
      'The clinic writes to parents, not the child. Save each client’s parents or guardians with their email and phone number; the Clients table shows the first one beside the child. When an email comes in, paste the address into the Clients search to find the child.',
    who: 'Owners, admins, schedulers and accountants (anyone who can edit clients)',
    needs: 'clients.edit',
    steps: [
      {
        text: 'Open Clients. Parent name and Parent email sit beside each child. “+1” means there is one more parent: click the client to see them all.',
      },
      {
        text: 'To add a parent, click the client. In the pane (or under All details on their profile), find Parents and contacts and click Add.',
        shot: { src: 'contacts-empty.png', caption: 'The client pane: Parents and contacts, with Add.' },
      },
      {
        text: 'Enter the parent’s name, their relationship (pick Mother, Father, Guardian… or type your own), the email they write from and their phone number. Only the name is required. Click Add contact. Add the other parent the same way.',
        shot: { src: 'contacts-form.png', caption: 'Add a parent or contact: name, relationship, email and phone number.' },
      },
      {
        text: 'They’re listed under Parents and contacts, and the first one is in the top row of the profile too. Click an email to write to them or a phone number to call it, or use the copy button beside it.',
        shot: { src: 'contacts-list.png', caption: 'Two parents, each with an email and a phone number.' },
      },
      {
        text: 'When an email comes in from a parent, paste their address (or type their name) into the Clients search. The child they belong to is listed.',
        shot: { src: 'contacts-search.png', caption: 'The Clients search finds the client from a parent’s email.' },
      },
    ],
    situations: [
      { when: 'The email isn’t a valid address', shows: '“Enter a valid email address.” under the field, and the button stays off.' },
      { when: 'The phone number has letters or fewer than 7 digits', shows: '“Enter a valid phone number.” under the field, and the button stays off. An extension such as “ext. 12” is fine.' },
      { when: 'You only know the name', shows: 'Leave the email empty; the row says “No email”. The search still finds the client by the name.' },
      { when: 'Two children share a parent', shows: 'Add the parent to each child. The search lists both.' },
      { when: 'A parent is removed', shows: 'The search no longer finds the client by their name or email.' },
      { when: 'No parent has been added yet', shows: 'The table says “None added” under Parent name and a dash under Parent email.' },
      { when: 'A child has more than one parent', shows: 'The table shows the first one added, with “+1” (or more). The search still matches any of them.' },
      { when: 'You don’t see the two parent columns', shows: 'A saved view may hide them. Open Display and tick Parent name and Parent email, then save the view again.' },
    ],
  },
  {
    id: 'notes',
    area: 'Clients',
    title: 'Keep notes on clients, staff, locations, services and appointments',
    summary:
      'Every client, staff member, location, service and appointment has a notes thread where the team can leave timestamped notes. Notes can’t be edited or deleted—if a note is wrong, mark it invalid with a reason so the full history stays intact.',
    who: 'Anyone who can see the record',
    needs: ['clients.read', 'staff.read', 'locations.read', 'services.read', 'appointments.read'],
    steps: [
      {
        text: 'Open Clients and click a row. Find Notes in the pane (or on the profile’s Overview tab, where you may need to click the Notes line to open it), type your note and click Add note (or press Ctrl+Enter).',
        shot: { src: 'notes-add.png', caption: 'The Notes section in the client pane, ready to add a note.' },
      },
      {
        text: 'Your note appears at the top with your name and the date and time. Once added, a note can’t be edited or deleted.',
        shot: { src: 'notes-list.png', caption: 'Added notes listed newest first with author and time.' },
      },
      {
        text: 'To correct a wrong note, click the ban icon (Mark invalid), type a short reason and confirm. The note stays struck through with who marked it invalid and why, tucked behind Show N invalid.',
        shot: { src: 'notes-invalid.png', caption: 'An invalidated note, struck through with the reason and hidden behind the toggle.' },
      },
      {
        text: 'The same Notes section appears on staff profiles, location details and the service pane (click a service on Services).',
        shot: { src: 'notes-service.png', caption: 'The Notes section inside the service pane on Services.' },
      },
      {
        text: 'For something about one session only, open the appointment (on Appointments or a calendar) and scroll down to Notes. It works the same way.',
        shot: { src: 'notes-appointment.png', caption: 'The Notes section at the bottom of the appointment details.' },
      },
      {
        text: 'Open Notes in the menu to see every note you have access to in one list, with search, record type, status and author filters. An appointment’s note also shows its date, time, service and therapist. Click any row to open that record.',
        shot: { src: 'notes-page.png', caption: 'The Notes page with filters and a list of notes across records.' },
      },
      {
        text: 'To write a note from there, click Add note. Pick the type (Client, Staff, Location, Service or Appointment), pick the record, type the note and click Add note. For an appointment, choose its date first, then pick it from that day’s list.',
        shot: { src: 'notes-page-add.png', caption: 'Adding a note to an appointment from the Notes page.' },
      },
    ],
    situations: [
      {
        when: 'A note was written on the wrong record',
        shows: 'Mark it invalid with a reason (such as “Written on wrong record”), then add the note on the right record.',
      },
      {
        when: 'Someone wants to mark a note invalid',
        shows: 'Only the note’s author, owners and admins see the Mark invalid button.',
      },
      {
        when: 'A staff member doesn’t have access to clients',
        shows: 'Client notes aren’t shown to them on client records or on the Notes page.',
      },
      {
        when: 'An appointment with notes gets a new therapist',
        shows: 'The notes move with it to the new session.',
      },
      {
        when: 'An appointment with notes is deleted',
        shows: 'Its notes stay on the Notes page, marked “Appointment deleted”. The row no longer opens anything.',
      },
      {
        when: 'A therapist can only see their own sessions',
        shows: 'Appointment notes aren’t shown to them. They need “See all sessions”.',
      },
      {
        when: 'Someone tries to delete or edit a note',
        shows: 'There is no edit or delete option—notes are permanent so the record’s history can’t be lost.',
      },
    ],
  },
  {
    id: 'therapist-assistant',
    area: 'Clients',
    title: 'Book a client who needs a therapist assistant',
    summary:
      'Some clients need a therapist assistant with a service. You switch that on once for the client; booking then saves the therapist’s session and the assistant’s session from one form, each with its own charge.',
    who: 'Owners, admins and schedulers',
    needs: 'appointments.create',
    steps: [
      {
        text: 'Open the client’s profile and go to the Goals and Services tab. Under Services and goals, click the pencil on each service that needs one, switch on Needs a therapist assistant and click Save. Preferred assistants then appear under the services: add them, and the first one is filled in for you when booking.',
        shot: { src: 'assistant-client.png', caption: 'The assistant switch at the bottom of a service’s pop-up.' },
      },
      {
        text: 'Book a session as usual. When you pick that client and service, Needs a therapist assistant appears with Also book the assistant ticked. Check the assistant and, if you have billing access, both charges, then click Book.',
        shot: { src: 'assistant-booking.png', caption: 'The booking form with the assistant picked and both charges.' },
      },
      {
        text: 'For weekly recurring sessions, add one for the therapist and another for the assistant with the service Therapy Assistance, at the same day and time. Until both exist, the therapist’s row warns you.',
        shot: { src: 'assistant-standing.png', caption: 'A recurring session warning that no assistant session covers it.' },
      },
    ],
    situations: [
      { when: 'You untick Also book the assistant', shows: 'Only the therapist is booked. The session is marked No assistant on the Appointments table until an assistant session covers it.' },
      { when: 'The client’s project in Clockify has no Therapy Assistance', shows: 'The form asks you to add it in Clockify; you can still book the therapist.' },
      { when: 'The therapist is booked but the assistant isn’t', shows: 'The form lists which assistant sessions failed. The therapist sessions stay booked; book again with the same details to add just the assistant.' },
      { when: 'You don’t have billing access', shows: 'The note and the assistant picker show, without charges.' },
      { when: 'Nobody can be picked', shows: 'Add Therapy Assistance to a staff member’s services. Anyone on the client’s avoid list is left out.' },
    ],
  },
  {
    id: 'pick-service',
    area: 'Scheduling',
    title: 'Pick the right service when booking',
    summary:
      'The service list follows the therapist and client you picked: it shows only the services on the client’s profile that the therapist offers. Every therapist, client and service list can be searched by typing.',
    who: 'Owners, admins and schedulers',
    needs: 'appointments.create',
    steps: [
      {
        text: 'Open New session (Calendar or Appointments). Pick the therapist, then the client. Type part of a name in any list to find it quickly.',
      },
      {
        text: 'Open Service. Only the services the client takes that this therapist offers on the session’s date are listed. Type to search them. Change the therapist or the date and the list changes too.',
      },
      {
        text: 'Need another one, for example a cancellation fee? Press Show all services at the bottom of the list. Services outside the client’s and therapist’s are marked so you can see why they were hidden. Booking one the therapist doesn’t offer shows a warning, and you can still book it.',
      },
    ],
    situations: [
      { when: 'The client has no services on their profile', shows: 'All of the client’s services in Clockify are listed. Add their services on the client profile to narrow the list.' },
      { when: 'The therapist has no Services offered', shows: 'The list follows the client only. Add them on the Staff page.' },
      { when: 'Nothing matches both', shows: 'The list says so. Press Show all services, or check the client’s services and the therapist’s Services offered.' },
      { when: 'Editing a session, a recurring session or a draft', shows: 'The same search and narrowing. In a bulk edit the list follows the client only, as the sessions can have different therapists.' },
    ],
  },
  {
    id: 'session-length',
    area: 'Scheduling',
    title: 'Set a session’s start, end and duration',
    summary: 'Type how long a session lasts in hours and minutes, and the end time follows. Start, end and duration always agree, so you only fill in the two you know.',
    who: 'Owners, admins and schedulers',
    needs: ['appointments.create', 'appointments.edit'],
    steps: [
      {
        text: 'Open New session, or open a session and click Edit. Type the Start time, then the Duration: hours in the first box, minutes in the second. The End moves by itself.',
        shot: { src: 'duration-booking.png', caption: 'Starts at 9:30, lasts 1 h 20 min: the end is filled in.' },
      },
      {
        text: 'Know the end instead? Type the End and the Duration follows. Change the Start later and the Duration stays the same, so the End moves with it.',
      },
      {
        text: 'Recurring sessions and draft sessions work the same way; there the box is called Length.',
        shot: { src: 'duration-recurring.png', caption: 'A recurring session: day, start, end and length.' },
      },
      {
        text: 'A weekly goal has a Session length too, on the client’s Goals and Services tab. Click the pencil beside the discipline, or Add goal. Type the length when the family agreed on one, or leave it empty when any length is fine.',
        shot: { src: 'duration-goal.png', caption: 'A weekly goal of 9 h, in 3 h sessions.' },
      },
    ],
    situations: [
      { when: 'You type 90 minutes', shows: 'It becomes 1 h 30 min when you leave the box. The up and down arrow keys add or take away an hour, or 5 minutes.' },
      { when: 'The duration is empty or zero', shows: 'The box turns red with “Enter how long it lasts”, and you can’t book or save until it’s filled in.' },
      { when: 'The end is before the start', shows: 'In New session and Edit it means the next day, and “Next day” shows under the End. A recurring or draft session must end by midnight and says so.' },
      { when: 'A recurring or draft session, or a weekly goal', shows: 'Lengths go in whole 5 minutes, up to 12 hours. Anything else shows what to change.' },
    ],
  },
  {
    id: 'weekly-goals',
    area: 'Clients',
    title: 'Set a client’s goals',
    summary:
      'The goal is how much of a discipline (ABA, OT or Speech) the family agreed to, a week or every 2 weeks. It sits under the discipline’s name, with one number for all its services together, and shows whether the recurring sessions give enough. How the hours are split between home, clinic and online comes from the recurring sessions.',
    who: 'Owners, admins and schedulers',
    needs: 'schedule.plan',
    steps: [
      {
        text: 'Open the client’s profile and go to the Goals and Services tab. Services and goals has a block per discipline. On the left you see the goal and how much of it the recurring sessions give. On the right are its services. Recurring, on a service’s row, says how much of it is there, and if it’s every 2 weeks.',
        shot: { src: 'goals-card.png', caption: 'One ABA goal of 8 h: 6 h at home and 2 h at the clinic.' },
      },
      {
        text: 'Click Add goal. Pick the discipline, hours or sessions, the amount, whether that’s every week or every 2 weeks, and the session length if one was agreed. Click Add goal. They don’t need a service of that discipline yet: its block appears, ready for them. If the block is already there, click Set goal in it.',
      },
      {
        text: 'Click Add in the discipline’s block to add each service they take, such as home and clinic. Only services of that discipline are listed. Pick its location and therapists, then click Add service. If the hours aren’t agreed yet, use Add a service without a goal under the blocks.',
      },
      {
        text: 'To correct a goal, click the pencil beside the discipline, change it and click Save goal. When the family agrees to a different amount from a date, click New goal from a date instead: the old goal ends the day before and is kept.',
        shot: { src: 'goals-change.png', caption: 'A goal opened from its discipline.' },
      },
      {
        text: 'If the recurring sessions don’t give enough, click Add on the Recurring sessions card below. The location and length are filled in from the service and its goal.',
      },
      {
        text: 'ABA supervision isn’t part of the weekly goal and isn’t booked: supervisors record it with a timer in Clockify. Under the ABA goal you see how many hours a client needs this month, from their weekly goal, and how many are recorded so far. The hours for each size of goal are in Settings → Configuration → Scheduling rules.',
        shot: { src: 'supervision-settings.png', caption: 'Hours of supervision a month for each weekly goal.' },
      },
    ],
    situations: [
      { when: 'The recurring sessions meet the goal', shows: 'A green tick under Recurring sessions, for example “6 of 6 h”. It’s amber when they give less, or more.' },
      { when: 'The goal is for every 2 weeks', shows: 'Both weeks count together, starting from the week of its From date. The week with no session isn’t marked short.' },
      { when: 'A new goal starts later', shows: 'Both are under the discipline: the current one with its last day, and the next one with its first day.' },
      { when: 'A goal has ended', shows: 'It’s under Show past goals, below the services.' },
      { when: 'A client has one service at home and one at the clinic', shows: 'One goal for both. Each service’s row says how much of it is there.' },
      { when: 'An assessment, supervision or a cancellation fee', shows: 'It doesn’t count towards the goal.' },
      { when: 'A client is short of supervision this month', shows: 'Only the numbers, for example “Supervision in December: 0.75 of 4 h recorded”. There’s no warning.' },
      { when: 'The service has no discipline', shows: 'Its goal is on its own row.' },
      { when: 'The goal was a mistake', shows: 'Click it, then Remove. If the agreement just changed, use New goal from a date.' },
      { when: 'You can’t plan schedules', shows: 'A Services tab with the services only, no goals.' },
    ],
  },
  {
    id: 'service-locations',
    area: 'Clients',
    title: 'Set where a client has each service',
    summary:
      'Each service a client takes has a location. It’s the one place a session’s location comes from: every form fills it in, and warns you if you pick a different one.',
    who: 'Owners, admins and schedulers',
    needs: 'schedule.plan',
    steps: [
      {
        text: 'Open the client’s profile and go to the Goals and Services tab. Under Services and goals, each row shows its location. No location yet with a Use button means their recurring sessions are all at that clinic: click it to check and save it.',
        shot: { src: 'locations-client.png', caption: 'A service with no location yet, and the suggestion.' },
      },
      {
        text: 'To pick or change one, click the pencil on the service. Choose a location, or No fixed location for in-home and online, and save.',
      },
      {
        text: 'If sessions are still planned somewhere else, they’re listed first: recurring sessions, drafts and booked ones. Choose Move them, or Keep them where they are.',
        shot: { src: 'locations-move.png', caption: 'Changing the clinic asks what to do with the sessions already planned.' },
      },
      {
        text: 'Book as usual. Once the client and service are picked, the location is filled in. The list shows the client’s location first, then Other locations. If you pick another, a warning names the usual clinic; you can still save.',
        shot: { src: 'locations-booking.png', caption: 'A different location picked, with the warning.' },
      },
    ],
    situations: [
      { when: 'The client takes only one service', shows: 'New session picks it for you, and fills in its location.' },
      { when: 'The service has no location yet', shows: 'The location follows the therapist’s hours at that time. Service location is in the client’s missing information.' },
      { when: 'The service has No fixed location', shows: 'The location stays blank.' },
      { when: 'You picked the location yourself', shows: 'It stays, unless you change the client or service.' },
      { when: 'You open a session that already exists', shows: 'It keeps its own location. It’s filled in again only if you change its client or service.' },
      { when: 'You move the sessions to another clinic', shows: 'Their rooms are cleared, so pick new ones. Sessions whose therapist works elsewhere then get a warning.' },
      { when: 'A session is somewhere else', shows: 'It is marked to check, naming the usual clinic: recurring, draft and booked ones still to come.' },
      { when: 'The session needs a therapist assistant', shows: 'The assistant’s session is booked at the same location as the therapist’s.' },
      { when: 'You want to change the price', shows: 'A location here doesn’t change the client’s rates.' },
    ],
  },
  {
    id: 'export-excel',
    area: 'Clients',
    title: 'Export a table to Excel',
    summary:
      'Download a table as an Excel (.xlsx) spreadsheet: Clients, Staff, Appointments, Services, a location’s rooms, Notes, the audit log, or Roles & access. You pick which rows, and the file matches what you see on screen.',
    who: 'Owners and admins by default (anyone with Export to Excel on Roles & access)',
    needs: 'data.export',
    steps: [
      {
        text: 'Open the page with the table. Set up the tab, search, filters, sort and visible columns you want, then click Export. On Locations the button is above the rooms table.',
        shot: { src: 'export-button.png', caption: 'The Export button in the Clients toolbar.' },
      },
      {
        text: 'Choose which rows. The choices depend on the table: ticked rows, this page or everything in the view. Read the notice (the download is recorded in the audit log), then click Export.',
        shot: { src: 'export-dialog.png', caption: 'The export dialog with row scope options and the privacy warning.' },
      },
      {
        text: 'Your browser downloads an .xlsx file named after the table and today’s date, such as clients-YYYY-MM-DD.xlsx, with the visible columns in their on-screen order. If any exported client is archived, an Archived in Clockify column is added after Client; Staff exports add Full name after Name.',
      },
    ],
    situations: [
      { when: 'You don’t see the Export button', shows: 'Your role doesn’t have the Export to Excel permission. An owner or admin can turn it on under Roles & access.' },
      { when: 'No rows are ticked', shows: 'Selected rows is off in the dialog; pick another choice.' },
      { when: 'You export Notes and more than 200 match', shows: 'The screen shows the first 200 (the newest, unless you sorted a column); the file has every note matching your filters.' },
      { when: 'You export the Audit log', shows: 'Choose the events loaded on screen, or all that match your filters, up to 10,000.' },
      { when: 'You export Roles & access with unsaved ticks', shows: 'The file holds what is saved; save first to include your changes.' },
      { when: 'You don’t have billing access', shows: 'Prices, rates and session amounts aren’t shown in the tables or included in the files.' },
      { when: 'There are no rows in the current view', shows: 'The Export button is off until you change or clear your filters.' },
    ],
  },
  {
    id: 'staff-profile',
    area: 'Staff',
    title: 'Find your way around a staff profile',
    summary:
      'A staff profile is laid out like a client’s: one row on top and a row of tabs. The top row says who they are, Overview what needs a look, and each of the other tabs holds one thing: their sessions, hours, services, clients, time off, chats and app access.',
    who: 'Anyone who can read staff (some tabs need more access)',
    needs: 'staff.read',
    steps: [
      {
        text: 'Open Staff and tap a card, or in List view double-click a row. The top row has their status (click it to change it), any badge such as No new clients, job title, sessions in the last 30 days and where they work. All details has the rest: gender, time at the clinic, experience, app account, first and last session, and the services they offer. Edit details changes their name, job title, dates and booking.',
        shot: { src: 'staff-profile-header.png', caption: 'The top row, and the tabs.' },
      },
      {
        text: 'To go to someone else, click their name in the bar at the top and search. Picking a person opens their profile here, on the tab you are on. The icon beside a name opens that profile in a new browser tab instead. On a phone, use the arrows button beside the name.',
        shot: { src: 'staff-profile-switcher.png', caption: 'Switching to another staff member.' },
      },
      {
        text: 'Overview starts with the Summary, their profile in a few sentences, with what needs a look first. Amber buttons beside the title appear when something is waiting, such as time off sessions to decide or recurring sessions to check: click one to go there. Beside the Summary (under it on a phone or a narrow window) are Upcoming appointment warnings, Missing information, their weekly hours goal, upcoming time off and, if the clinic uses it, where they work. Their week in numbers and the notes are under the Summary; on small screens, click the Notes line to open it.',
        shot: { src: 'staff-profile-overview.png', caption: 'The Overview tab.' },
      },
      {
        text: 'Clients lists who they see, and Clients to avoid is on the same tab. Click Add to keep a client and this therapist apart: pick the client, a reason and a note.',
        shot: { src: 'staff-profile-clients.png', caption: 'The Clients tab, with a client to avoid.' },
      },
      {
        text: 'Conversations shows the chats you’re in where this person was shared. Click one to open it at that message, or Share in chat to send their profile to someone. The number on the tab is how many there are.',
        shot: { src: 'staff-profile-conversations.png', caption: 'The Conversations tab.' },
      },
    ],
    situations: [
      { when: 'You can read clients but can’t plan schedules', shows: 'The Clients tab has only Clients to avoid.' },
      { when: 'You can’t use Team chat', shows: 'No Conversations tab.' },
      { when: 'You don’t manage accounts', shows: 'No Access tab.' },
      { when: 'Nothing is missing', shows: 'No Missing information card.' },
      { when: 'On a phone', shows: 'A shorter top with the name, status and badges. What is under All details, and Edit details, are on a Details tab.' },
    ],
  },
  {
    id: 'profile-summary',
    area: 'Getting started',
    title: 'Read a client’s or therapist’s profile in plain English',
    summary:
      'The Summary at the top of Overview says what’s on a profile in a few short sentences, so you don’t have to open every tab. The app writes it from what’s on the profile each time you open it. No AI is used, and nothing is sent anywhere.',
    who: 'Anyone who can read clients or staff',
    needs: ['clients.read', 'staff.read'],
    steps: [
      {
        text: 'Open a client’s profile. The Summary says who they are, their usual week, how this week compares with the hours agreed, what’s coming up, what needs a look, what to keep in mind, and the latest note.',
        shot: { src: 'summary-client.png', caption: 'A client’s Summary.' },
      },
      {
        text: 'Open a therapist’s profile for the same: their working hours, usual week, this week against their goal, regular clients, time off, and clients they must never be booked with.',
        shot: { src: 'summary-staff.png', caption: 'A therapist’s Summary.' },
      },
      { text: 'Click a line with an arrow to open the tab it comes from, for example Usual week for Recurring sessions. To change something, change it on that tab: the Summary follows.' },
    ],
    situations: [
      { when: 'A line isn’t there', shows: 'There’s nothing to say about it, or your access doesn’t include it. For example, the usual week needs schedule planning access.' },
      { when: 'Nothing needs a look', shows: '“Nothing right now.”' },
      { when: 'A session this week was cancelled', shows: 'It’s counted in the week and said to be cancelled. If it was the next one, the Summary gives the next one that is going ahead.' },
      { when: 'A note is long', shows: 'The latest note is shown as it was written. The Summary doesn’t shorten or explain notes.' },
      { when: 'Part of the profile didn’t load', shows: 'A line at the bottom says so. Reload the page.' },
    ],
  },
  {
    id: 'profile-new-tab',
    area: 'Getting started',
    title: 'Open a client’s or therapist’s profile in a new tab',
    summary:
      'Wherever you see a client’s or therapist’s name, a small button beside it (a square with an arrow) opens their profile in a new browser tab. The page you were on stays as it was, so you don’t lose your place or type the name again.',
    who: 'Anyone who can read clients or staff',
    needs: ['clients.read', 'staff.read'],
    steps: [
      {
        text: 'On a calendar, click a session. In Appointment details, click the button beside the client’s name, or the one beside the therapist’s name under Staff.',
        shot: { src: 'new-tab-session.png', caption: 'The button beside the client’s name in Appointment details.' },
      },
      {
        text: 'In lists, the same button is beside each name: Appointments, Weekly recurring sessions, Clients, Staff, Notes, Time off, Slot Finder, Sick-day cover and Schedule Proposals. It also shows on profiles, such as a therapist’s Clients tab.',
        shot: { src: 'new-tab-table.png', caption: 'The buttons on the Appointments page.' },
      },
      { text: 'When you’re done, close the new tab. You’re back where you were.' },
    ],
    situations: [
      { when: 'You can’t open that kind of profile', shows: 'No button beside the name.' },
      { when: 'The session isn’t for a client, such as admin hours', shows: 'No button for the client.' },
      { when: 'The new tab says “Pick a client”', shows: 'The hand-off didn’t reach it, for example because the first tab was closed too soon. Click the button again.' },
      { when: 'Nothing opens', shows: 'The browser may be blocking pop-ups. Allow them for VitalHIS and click again.' },
    ],
  },
  {
    id: 'staff-missing-info',
    area: 'Staff',
    title: 'Find what’s missing on staff and fill it in',
    summary:
      'Booking works better the more it knows about a therapist. The Staff table shows their availability and weekly hours goal, or “Not set”, and how much is missing for each person. Open someone’s profile and Overview lists what’s missing; click an item to go straight to where it’s filled in.',
    who: 'Anyone who can read staff. Filling things in needs “Edit staff”.',
    needs: 'staff.read',
    steps: [
      {
        text: 'Open Staff (choose List if you see cards). Missing info shows how many things are missing for each person, and which. Point at it to see them all. Click the column title to put the people with the most missing first. In Cards, each card says how many are missing.',
        shot: { src: 'staff-missing-column.png', caption: 'The Missing info column.' },
      },
      {
        text: 'Scroll right for Availability (the weekdays they have hours on) and Weekly hours goal. Anything not filled in says “Not set”. Booking, Gender, Where they work, Job title, Joined the clinic and Last day can be switched on under Display.',
        shot: { src: 'staff-missing-values.png', caption: 'Availability and weekly hours goal, or “Not set”.' },
      },
      {
        text: 'To work through one thing at a time, click Filter, choose Missing info and tick it, for example Weekly hours goal. The number beside each is how many people miss it.',
        shot: { src: 'staff-missing-filter.png', caption: 'Only the people with no weekly hours goal.' },
      },
      {
        text: 'Double-click someone. On Overview, Missing information lists each thing and where it’s filled in. Point at one to read why it matters; on a phone that’s written under it.',
        shot: { src: 'staff-missing-overview.png', caption: 'Missing information on the Overview tab.' },
      },
      {
        text: 'Click an item. The right tab opens, with the pop-up to add it or the field outlined. Fill it in and save. Back on Overview, it’s gone from the list. Use Next at the top for the next person in your filtered list.',
        shot: { src: 'staff-missing-fill.png', caption: 'Clicking Services offered opens its tab with the field outlined.' },
      },
    ],
    situations: [
      { when: 'Nothing is missing', shows: '“Nothing missing” in the table, and no Missing information card on Overview.' },
      { when: 'They’re inactive, Not bookable or past their last day', shows: 'A dash. Nobody is booking them, so nothing counts as missing.' },
      { when: 'Their hours have ended', shows: 'Availability is missing again. Hours that start later count as filled in.' },
      { when: 'New hours are still waiting for approval', shows: 'Availability stays missing until they’re approved.' },
      { when: 'Where they work is switched off in Settings', shows: 'It isn’t a column, and it isn’t asked for.' },
      { when: 'Only a least or a most is set for the week', shows: 'The goal counts as filled in, such as “up to 30 h”.' },
      { when: 'You can’t edit staff', shows: 'The list is there to read, without links.' },
    ],
  },
  {
    id: 'staff-last-day',
    area: 'Staff',
    title: 'Enter a therapist’s last day',
    summary:
      'When a therapist is leaving, enter their last day once. The app stops new clients being booked for them right away, and the day after their last day it sets them to inactive, turns their app account off and tells owners and admins.',
    who: 'Admins and owners (anyone who can edit staff)',
    needs: 'staff.edit',
    steps: [
      {
        text: 'Open the therapist’s profile (Staff, then their name) and click Edit details. Enter the Last day. If their booking is Open, the Booking field says it will change to No new clients. Click Save.',
        shot: { src: 'last-day-form.png', caption: 'Edit details: a last day entered, and the booking note saying it will change.' },
      },
      {
        text: 'A pop-up says what changed: booking is now No new clients (they keep their current clients), and what happens after the last day. Click OK. If clients need someone else (a recurring session with this therapist, or only them for a service), it says how many and offers Switch clients.',
        shot: { src: 'last-day-popup.png', caption: 'Last day saved: booking changed to No new clients.' },
      },
      {
        text: 'If the last day has already passed (for example, entered late), the Booking field says it will change to Not bookable. Click Save.',
        shot: { src: 'last-day-past-form.png', caption: 'A last day in the past: booking will change to Not bookable.' },
      },
      {
        text: 'The pop-up says booking changed to Not bookable and that they’re now inactive. Owners and admins get the notification right away.',
        shot: { src: 'last-day-past-popup.png', caption: 'Last day saved: Not bookable and inactive straight away.' },
      },
      {
        text: 'While a therapist is inactive, Booking stays Not bookable and can’t be changed. Set them back to active first (Status, at the top of their profile); they stay Not bookable until you change it.',
        shot: { src: 'last-day-inactive-booking.png', caption: 'An inactive therapist: Booking is locked at Not bookable.' },
      },
      {
        text: 'The day after the last day, the app sets them to inactive and Not bookable and turns their app account off. Owners and admins get a notification in the bell and on the Notifications page. Close it with X once you’ve seen it.',
        shot: { src: 'last-day-notification.png', caption: 'Notifications: a therapist has left, with their last day and the account turned off.' },
      },
      {
        text: 'To stop these notifications, open Settings in the menu, choose Configuration, then Notifications. Under Therapists, switch off “A therapist’s last day has passed”. The therapist still goes inactive; only the notification stops.',
        shot: { src: 'last-day-settings.png', caption: 'Settings → Notifications: switches grouped by module.' },
      },
    ],
    situations: [
      { when: 'Their booking is No new clients or Not bookable already', shows: 'Booking is left as it is; the pop-up only says what happens after the last day.' },
      { when: 'You change Booking yourself in the same save', shows: 'Your choice is kept.' },
      { when: 'The last day you enter has already passed', shows: 'Before you save, the Booking field says it will change to Not bookable. On save they go inactive and Not bookable (account off), and the pop-up says so.' },
      { when: 'A therapist is inactive, however it happened', shows: 'Booking is always Not bookable and can’t be changed in Edit details. Set back to active, they stay Not bookable until you change it.' },
      { when: 'They’re staying after all', shows: 'Change or clear the last day and turn them back on. Turned on by hand, they stay on; only a new last day starts it again.' },
      { when: 'They have an app account you can’t change, such as an Admin’s when you don’t see dollar values', shows: 'The last day isn’t saved and a message says who can enter it, because it would turn their account off.' },
      { when: 'Clients have a recurring session with them, or only them for a service', shows: 'How many, before and after you save, with a Switch clients button. After the last day, each client without someone new shows an issue on Overview.' },
      { when: 'They have an owner account', shows: 'The staff record goes inactive, but owner accounts are never turned off by a date.' },
    ],
  },
  {
    id: 'switch-clients',
    area: 'Staff',
    title: 'Switch a therapist’s clients to someone else',
    summary:
      'The Clients tab on a therapist’s profile shows who would need someone else if they left, and who they only covered. When a therapist is leaving, hand their clients to others from a day you pick. If a therapist has left and nobody took over a client who has only them, the client’s Overview says so until you choose someone.',
    who: 'Scheduling team, admins and owners (schedule planning access)',
    needs: 'schedule.plan',
    prereqs: [{ guide: 'standing-sessions', text: 'Clients’ recurring sessions are entered: they’re what makes a client regular for a therapist.' }],
    steps: [
      {
        text: 'Open the therapist’s profile (Staff, then their name) and click the Clients tab. Regular clients need someone else when the therapist leaves. For No recurring session, open the client and add the recurring session if there should be one. Coverage only needs nothing.',
        shot: { src: 'caseload-groups.png', caption: 'One regular client, three to check, and two who were only covered.' },
      },
      {
        text: 'For a service only one person may do, such as ABA Supervision, give each client their supervisor: open the client, go to Goals and Services, click the pencil on ABA Supervision, pick the therapist and switch on Only them. Click Save. Anyone else booked for it is flagged.',
        shot: { src: 'flags-profile.png', caption: 'Therapists on a service, with Only them switched on.' },
      },
      {
        text: 'When a therapist is leaving, enter their Last day (Staff, their name, Edit details). The form says how many clients need someone else.',
        shot: { src: 'caseload-last-day.png', caption: 'Edit details: two clients have only this therapist.' },
      },
      {
        text: 'Save, then click Switch clients in the pop-up. Click Later to do it another time.',
        shot: { src: 'caseload-last-day-saved.png', caption: 'Last day saved, with Switch clients.' },
      },
      {
        text: 'You can also start from the Clients tab on the therapist’s profile, whether or not they are leaving. Tick the clients, or Select all in a group, and click Switch. Pick a service at the top to see only its clients.',
        shot: { src: 'caseload-tab.png', caption: 'The Clients tab with two clients ticked.' },
      },
      {
        text: 'Check the day the new therapist starts (the day after the last day, if there is one). Pick the same therapist for all, or a different one for each client. The amber box lists the sessions still planned with the current therapist from that day: give them to the new therapist, remove them, or leave them. Click Switch.',
        shot: { src: 'caseload-switch.png', caption: 'Two clients going to Marcus from January 1, with their recurring sessions.' },
      },
      {
        text: 'The Clients tab now says until when they have each client, and who is next.',
        shot: { src: 'caseload-planned.png', caption: 'The switch is planned.' },
      },
      {
        text: 'The client’s Goals and Services shows both therapists with their dates.',
        shot: { src: 'caseload-client.png', caption: 'ABA Supervision: one therapist until December 31, the next from January 1.' },
      },
      {
        text: 'If a therapist has left and nobody took over, the client’s Overview shows it in red. Click Choose who takes over.',
        shot: { src: 'caseload-left.png', caption: 'The issue on Overview: the supervisor has left.' },
      },
      {
        text: 'Pick the new therapist and click Switch. The issue is gone.',
        shot: { src: 'caseload-take-over.png', caption: 'Choosing who takes over for one client.' },
      },
    ],
    situations: [
      { when: 'A client says Not listed', shows: 'The therapist isn’t on the client’s services, but sees them. Switching the client lists the new therapist.' },
      { when: 'Several clients under No recurring session come every week', shows: 'Add their recurring sessions. Or switch on Regular without a recurring session in Settings, Scheduling rules, so clients seen in enough of the last 4 weeks count as regular. It’s off to start with.' },
      { when: 'You want every client whose therapist has left', shows: 'On Clients, filter by Missing info and tick Replacement therapist.' },
      { when: 'Sessions are already booked with the current therapist after that day', shows: 'They are counted in the pop-up, with how many are close. “Remove them” deletes them; otherwise they stay and are flagged until you change the therapist on each from the calendar.' },
      { when: 'The new therapist is on the client’s avoid list, breaks the gender rule or leaves before that day', shows: 'It says so beside the client. Pick someone else before you can save.' },
      { when: 'Nobody else offers the service', shows: '“Nobody else offers this service”. Add the service on another therapist’s Services tab first.' },
      { when: 'The new therapist isn’t available at that time', shows: 'The recurring session moves and is flagged to check on the client’s Recurring sessions tab.' },
      { when: 'You leave a client without a new therapist', shows: 'They stay with the current one. Once that therapist has left, the client shows the issue.' },
      { when: 'The therapist is listed without Only them', shows: 'They can be switched, but there is no issue when they leave.' },
    ],
  },
  {
    id: 'table-sort-filter',
    area: 'Clients',
    title: 'Sort and filter any table',
    summary:
      'Every list sorts by any of its columns and filters on any of them: Clients, Appointments, Weekly recurring sessions, Staff, Services, Notes, the audit log and a location’s rooms.',
    who: 'Everyone, on the pages they can open',
    needs: 'everyone',
    steps: [
      {
        text: 'Click a column’s name to sort by it. An arrow shows which way; click again to turn it around. On Clients, the tabs above the table also narrow the list: Active, New, On hold, Stopped service, Archived and All.',
        shot: { src: 'table-sorted.png', caption: 'Clients sorted by parent name.' },
      },
      {
        text: 'Click Filter (or press F) and pick the column to filter.',
        shot: { src: 'table-filter-menu.png', caption: 'The Filter menu lists the columns.' },
      },
      {
        text: 'For words such as a name, type part of it and click Apply. For a date or a number, fill in From, To or both.',
        shot: { src: 'table-filter-text.png', caption: 'Parent name contains what you type.' },
      },
      {
        text: 'For a column with set values, such as Status or Service, tick the ones you want. The number beside each is how many rows have it.',
        shot: { src: 'table-filter-values.png', caption: 'Appointments filtered by status.' },
      },
      {
        text: 'Each filter shows as a chip above the table. Click its X to remove it, or Clear all.',
      },
    ],
    situations: [
      { when: 'A choice has 0 beside it', shows: 'Nothing in the dates or tab you have open has it, for example a client with no session this week. You can still tick it, then move the dates: the filter stays on. The calendars’ Filter works the same way.' },
      { when: 'You’re on Staff or Clients', shows: 'A list on a computer, with sortable column headers, column picking (Display) and bulk edit; cards on a phone. Cards and List on the bar switch between them, and your choice is remembered on that device.' },
      { when: 'A column’s name has an ⓘ', shows: 'Click the name to sort. The ⓘ beside it appears when you point at the header and explains the column.' },
      { when: 'Nothing matches', shows: 'The table says so, with a button to clear the filters.' },
      { when: 'You can’t find a client on Clients', shows: 'Look at the tab. Active shows only clients set to Active; New, On hold and Stopped service have their own tabs, and All has everyone.' },
      { when: 'You filter Notes or the audit log', shows: 'The filter looks through all of them, not just the rows on screen.' },
      { when: 'You filter a location’s rooms and export', shows: 'The file has every room there, filtered or not.' },
    ],
  },
  {
    id: 'client-add',
    area: 'Clients',
    title: 'Add a client',
    summary: 'Enter the name and pick a template. The app adds the client here and in Clockify, with the template’s services and prices, and opens their profile.',
    who: 'Owners, admins (with or without billing) and accountants (anyone whose role has Add clients)',
    needs: 'clients.create',
    steps: [
      {
        text: 'Open Clients and click Add client, at the top right.',
        shot: { src: 'client-add-button.png', caption: 'Add client on the Clients page.' },
      },
      {
        text: 'Type the name the way your other clients are written, for example with their initials in brackets. Pick the Template: it decides the services and prices the client starts with. The list shows names only. Then click Add client.',
        shot: { src: 'client-add-form.png', caption: 'The name and the template.' },
      },
      {
        text: 'Their profile opens with the status New. The price group is filled in from the template, and only people who see dollar values see it. Go through Missing information to add the rest: contacts, services, goals and availability.',
      },
    ],
    situations: [
      { when: 'There is already a client with almost the same name', shows: 'The form lists them and saves nothing yet. If it’s a different child, click Add anyway; if not, click Cancel.', },
      { when: 'The name is exactly the same as another client’s', shows: 'The client isn’t added. Look under the All tab, or add something to the name to tell them apart.' },
      { when: 'A price list is missing from Template', shows: 'Only projects marked as a template in Clockify are listed. Mark it there; it shows after the next sync.' },
      { when: 'Clockify doesn’t answer', shows: 'A message says the client wasn’t confirmed. Look for them on Clients after the next sync before adding them again.' },
      { when: 'You fill in the family (Client) on a project in Clockify', shows: 'The app leaves it empty. Add it in Clockify if you still use it there; parents and contacts are kept on the profile here.' },
      { when: 'You don’t see Add client', shows: 'Your role doesn’t have Add clients. An owner or admin can change that on Roles & access.' },
    ],
  },
  {
    id: 'client-new',
    area: 'Clients',
    title: 'Fill in a new client',
    summary: 'A client added here or in Clockify starts with the status New, so you can see whose details still need filling in.',
    who: 'Admins and owners (anyone who can edit clients)',
    needs: 'clients.edit',
    steps: [
      {
        text: 'Open Clients. New clients carry a green New badge in the Status column. To see only them, click the New tab above the table.',
        shot: { src: 'client-status-new.png', caption: 'A client’s profile showing the New badge.' },
      },
      {
        text: 'Click the client and fill in what you know: parents and contacts, services taken, weekly goals, recurring sessions and price group.',
      },
      {
        text: 'Set Status to Active (or On hold) once their details are in.',
      },
    ],
    situations: [
      { when: 'A new client already has sessions', shows: 'They stay New until someone changes the status.' },
      { when: 'You plan schedules or look at the Calendar', shows: 'New clients are included, the same as Active ones.' },
    ],
  },
  {
    id: 'client-last-day',
    area: 'Clients',
    title: 'Enter a client’s last day',
    summary:
      'When a family tells you their last day, enter it once. The day after it, the app sets the client to Stopped service and tells owners and admins.',
    who: 'Admins and owners (anyone who can edit clients)',
    needs: 'clients.edit',
    steps: [
      {
        text: 'Open Clients and click the client (or open their profile). Under Status, pick the date in Last day and click Save. On the profile, click All details, then the pencil beside Last day.',
        shot: { src: 'client-last-day-field.png', caption: 'The Last day field under Status.' },
      },
      {
        text: 'The day after the last day, their status changes to Stopped service and a notification appears in the bell and on the Notifications page. Close it with X once you’ve seen it.',
        shot: { src: 'client-last-day-notification.png', caption: 'Notifications: a client has stopped service.' },
      },
      {
        text: 'On the client’s Schedule tab, and in the Calendar’s Client view, every day after the last day is hatched and marked Left.',
        shot: { src: 'client-last-day-schedule.png', caption: 'A last day of Wednesday: Thursday onwards shows Left.' },
      },
      {
        text: 'To stop these notifications, open Settings in the menu, choose Configuration, then Notifications. Under Clients, switch off “A client’s last day has passed”. The status still changes; only the notification stops.',
        shot: { src: 'client-last-day-settings.png', caption: 'Settings → Notifications: the client switch.' },
      },
    ],
    situations: [
      { when: 'The date you enter has already passed', shows: 'Before you save, a note says the status will change. On save the client is set to Stopped service right away.' },
      { when: 'They’re continuing after all', shows: 'Set Status back to Active and change or clear the last day. Set back by hand, they stay Active; only a new date starts it again.' },
      { when: 'They are already on Stopped service', shows: 'The date is saved and no notification is sent.' },
      { when: 'You look for them on Clients', shows: 'They’re under the Stopped service tab, not Active.' },
      { when: 'They have sessions booked in Clockify after that day', shows: 'Those are not removed, and each gets the warning “After the client’s last day”. Take them out in Clockify or the Schedule.' },
      { when: 'They have recurring sessions', shows: 'Those stay on the profile as a record. None is drafted or published after the last day. A session on the last day itself is published as usual.' },
      { when: 'A draft was made before you entered the last day', shows: 'Its sessions after that day get a red outline and the warning “After the client’s last day”. Publishing leaves them in the draft and says why. Remove them, or correct the date.' },
    ],
  },
  {
    id: 'client-date-of-birth',
    area: 'Clients',
    title: 'Enter a client’s date of birth and see their age',
    summary:
      'Enter the date of birth once, from the registration form. The app works out the age from it and keeps it right, so nobody has to update it after a birthday.',
    who: 'Admins and owners (anyone who can edit clients)',
    needs: 'clients.edit',
    steps: [
      {
        text: 'Open the client’s profile. Their age today is in the top row. Click All details for the date of birth. On a phone it’s on the Details tab, and it’s also in the pane on the Clients page.',
        shot: { src: 'date-of-birth-card.png', caption: 'The date of birth and age, under All details.' },
      },
      {
        text: 'Click the pencil beside it and pick the date. The pop-up shows the age it gives, so a wrong year is easy to spot. Click Save.',
        shot: { src: 'date-of-birth-dialog.png', caption: 'The age shows before you save.' },
      },
      {
        text: 'To see it for everyone, open Clients in List view, click Display and turn on Date of birth and Age. Click a column’s name to sort by it. Both are in the Excel export too.',
        shot: { src: 'date-of-birth-list.png', caption: 'The Date of birth and Age columns.' },
      },
    ],
    situations: [
      { when: 'The client is under two', shows: 'The age is in months, such as “14 months”.' },
      { when: 'No date is entered', shows: '“None set” on the profile and “Not set” in the list. Nothing about scheduling changes.' },
      { when: 'You pick a day in the future', shows: 'It isn’t saved.' },
      { when: 'You want only some ages', shows: 'Use Filter on the Clients page: Date of birth, before or after a day.' },
    ],
  },
  {
    id: 'client-start-date',
    area: 'Clients',
    title: 'Enter a client’s start date',
    summary:
      'The day a client starts service. Their recurring sessions start from it, and the sessions made ahead every week never come before it.',
    who: 'Admins and owners (anyone who can edit clients)',
    needs: 'clients.edit',
    steps: [
      {
        text: 'Open the client’s profile and click All details, then the pencil beside Start date (or use Start date above Last day in the Clients page pane). Pick the day and click Save.',
        shot: { src: 'client-start-date.png', caption: 'Setting a start date.' },
      },
      {
        text: 'Add their recurring sessions: From fills in with the start date. A recurring session that begins earlier shows “Starts before the client’s start date” under To check.',
      },
    ],
    situations: [
      { when: 'The start date is after the last day', shows: 'It isn’t saved, and a message says the start date can’t be after the last day.' },
      { when: 'No start date is set', shows: 'Nothing changes: recurring sessions start today by default.' },
    ],
  },
  {
    id: 'staff-full-name',
    area: 'Staff',
    title: 'Add a staff member’s full name',
    summary:
      'Staff show with the name Clockify gives them (often a first name or a short name). Add their full name on the profile: it heads the profile and shows under the Clockify name on the Staff page.',
    who: 'Owners, admins and anyone who can edit staff',
    needs: 'staff.edit',
    steps: [
      { text: 'On Staff, double-click the person’s row to open their profile (or tap their card, if you see cards), then click Edit details.' },
      { text: 'Type their full name in Full name and click Save. The Clockify name stays as it is: it can only be changed in Clockify.' },
    ],
    situations: [
      { when: 'A full name is set', shows: 'The profile heading shows the full name, with “Clockify name: …” under it. The Staff page shows the full name under the Clockify name.' },
      { when: 'You search the Staff page', shows: 'Both names are searched, so a surname finds them.' },
      { when: 'You empty the Full name field and save', shows: 'The full name is removed and the profile shows the Clockify name again.' },
    ],
  },
  {
    id: 'users',
    area: 'Admin',
    title: 'Add a user and choose their access',
    summary:
      'The Users page lists everyone who can sign in. Add someone, pick a role, and they choose their own password with a link. Then connect therapists to their staff profile so they see their own sessions.',
    who: 'Owners and admins (Manage accounts and access)',
    needs: 'users.manage',
    steps: [
      {
        text: 'Open Settings in the menu, choose Organization, then Users, and click Add user. Type their name and email, and pick a role. The box under the role lists what it can do. Click Add user.',
        shot: { src: 'users-add.png', caption: 'The Add a user form, with what the Therapist role can do.' },
      },
      {
        text: 'They get an email with a link to choose their own password. If the app couldn’t send it, copy the link shown and send it to them yourself. Only send it to them: anyone with the link can set up the account.',
        shot: { src: 'users-link.png', caption: 'The link to copy when it couldn’t be emailed.' },
      },
      {
        text: 'For a therapist, open Staff, click their name and pick the new account under App account. You can do this before they choose a password.',
        shot: { src: 'users-connect.png', caption: 'The staff member, connected to the account.' },
      },
      {
        text: 'Back on Users, check the list. Click a name to change the name or role, get a new link, or turn the account off.',
        shot: { src: 'users-list.png', caption: 'A therapist still to connect shows “Connect on Staff”.' },
      },
    ],
    situations: [
      { when: 'They haven’t chosen a password yet', shows: 'Waiting, and the date their link stops working. They can’t sign in until they use it.' },
      { when: 'Their link expired or got lost', shows: 'Click their name, then New set-up link. The old link stops working.' },
      { when: 'They forgot their password', shows: 'Click their name, then Password reset link. See “Reset someone’s password”.' },
      { when: 'You typed the wrong email', shows: 'Click their name, then Remove, and add them again. Remove is only there until they choose a password.' },
      { when: 'Someone leaves', shows: 'Click their name, then Turn off account. They’re signed out right away and nothing is deleted.' },
      { when: 'A therapist isn’t connected', shows: 'An amber “Connect on Staff” in the list. They can sign in but see no sessions.' },
      { when: 'Someone was invited from their staff profile', shows: 'Invited. They’re connected on their own when they accept.' },
      { when: 'You open your own account', shows: 'You can change your name but not your role. Another owner changes an owner’s role; for anyone else it’s someone else who manages accounts.' },
      { when: 'An admin opens an owner’s account', shows: 'They can look but not change it.' },
      { when: 'Someone should run the office but not see money', shows: 'Pick the Admin (no billing) role.' },
      { when: 'You want one role to do more or less', shows: 'Change it in Settings, Organization, Roles & access. It changes for everyone with that role.' },
    ],
  },
  {
    id: 'password-reset',
    area: 'Admin',
    title: 'Reset someone’s password',
    summary:
      'Someone forgot their password or can’t sign in. Send them a one-time link to choose a new one, from the Users page.',
    who: 'Owners and admins (Manage accounts and access)',
    needs: 'users.manage',
    steps: [
      {
        text: 'Open Settings in the menu, choose Organization, then Users. Click the person’s name, then Password reset link.',
        shot: { src: 'reset-button.png', caption: 'An account that already has a password.' },
      },
      {
        text: 'They get an email with the link. If the app couldn’t send it, copy the link shown and send it to them yourself, and only to them: whoever has it can sign in as that person.',
        shot: { src: 'reset-link.png', caption: 'The link to copy when it couldn’t be emailed.' },
      },
      {
        text: 'They open the link within 24 hours, type a new password twice and click Save new password. They’re signed in, and signed out everywhere else.',
        shot: { src: 'reset-page.png', caption: 'The page the link opens.' },
      },
    ],
    situations: [
      { when: 'They haven’t used the link yet', shows: 'Their current password still works. Their account on Users says a password reset link is open.' },
      { when: 'The link expired, got lost or was already used', shows: 'They see “This link can’t be used”. Send another: the older one stops working.' },
      { when: 'They were locked out after wrong passwords', shows: 'Saving a new password unlocks the account.' },
      { when: 'You turn their account off or change their role before they use it', shows: 'The link stops working. Send a new one.' },
      { when: 'The account is turned off', shows: 'There’s no reset link. Turn the account back on first.' },
      { when: 'They never chose a password', shows: 'The button is New set-up link instead.' },
      { when: 'It’s your own password', shows: 'You can’t send yourself a link. Ask an owner or someone else who manages accounts.' },
      { when: 'An admin opens an owner’s account', shows: 'No reset link: only an owner can send one to an owner.' },
    ],
  },
  {
    id: 'admin-no-billing',
    area: 'Admin',
    title: 'Give someone admin access without dollar values',
    summary:
      'The Admin (no billing) role can run the office like an Admin, but never sees a rate, a session amount, a price group, or whether a session is billable.',
    who: 'Owners and admins (Manage accounts and access)',
    needs: 'users.manage',
    steps: [
      {
        text: 'Open Settings, Organization, Users and click Add user. Type their name and email, and pick Admin (no billing) as the role. For someone who already has an account, click their name and change the role instead.',
        shot: { src: 'no-billing-add.png', caption: 'The box under the role lists everything it can do. Nothing about billing is there.' },
      },
      {
        text: 'That’s all: it applies from their next click. On Appointments they see the sessions without Billable or Amount, and without the Billable and Non-billable tabs.',
        shot: { src: 'no-billing-appointments.png', caption: 'Appointments as an Admin (no billing) sees it.' },
      },
    ],
    situations: [
      { when: 'They book a session', shows: 'No Billable switch. The session is booked as billable.' },
      { when: 'They edit a session', shows: 'No Billable switch. It stays billable or non-billable, as it was.' },
      { when: 'A status says billable or non-billable', shows: 'The status without those words, such as “Cancellation - Less than 24hr Notice”.' },
      { when: 'They open a client or the Services page', shows: 'No price group, rates or Billing tab.' },
      { when: 'They export to Excel or ask Ask VitalHIS', shows: 'No amounts and nothing about billable.' },
      { when: 'They try to give themselves more', shows: 'They can’t change their own role, open Roles & access, or give a role that sees something they don’t.' },
      { when: 'They invite a scheduler or therapist', shows: 'It’s refused, because those roles see which sessions are billable. An owner or admin sends the invite. To let them invite therapists, untick See billable or non-billable for Therapist on Roles & access.' },
      { when: 'Someone leaves', shows: 'They can turn off a scheduler’s or therapist’s account and enter their last day, but not for an Owner, Admin or Accountant.' },
      { when: 'You want another role to stop seeing billable', shows: 'On Roles & access, untick See billable or non-billable for that role. Schedulers and therapists see it unless you do.' },
    ],
  },
  {
    id: 'assistant-connector',
    area: 'Admin',
    title: 'Connect Claude as the clinic’s assistant',
    summary:
      'Claude can book, change and cancel sessions, sort out the sessions of a therapist who is away or cancelled, edit clients and the services they take, and plan recurring sessions, weekly goals, when a client can come, therapists’ hours, services and time off. It can look at everything else, including dollar values, Settings and the audit log, but not change it. It works as its own account, so you choose what it can do and the audit log shows what it did. It can’t delete anything.',
    who: 'Owners (with access to the app’s server)',
    needs: 'users.manage',
    prereqs: [
      { text: 'Check that your agreement with the AI provider covers client health information. Claude can read client names, dates of birth, sessions, notes and parents’ contact details.' },
      { text: 'Make the assistant’s account and key on the server. The key is shown once. Never paste it into a chat or an email.' },
    ],
    steps: [
      {
        text: 'Open Settings, Organization, Users and click the assistant. Its role should be Assistant, and the box below lists what it can do. To change that, click Change what each role can do and tick or untick the Assistant column. It applies from its next request.',
        shot: { src: 'assistant-role.png', caption: 'The assistant’s account, with what its role can do.' },
      },
      { text: 'In Claude, open Customize, then Connectors. Click Add, then Add custom connector. Enter your VitalHIS address followed by /api/mcp.' },
      { text: 'Under Sign-in method choose API key and paste the key. Under Send as choose Authorization: Bearer, then click Add.' },
      { text: 'Ask Claude to list tomorrow’s sessions. When that works, ask it to book one for a test client. Check what it is about to save before you allow it.' },
    ],
    situations: [
      { when: 'A new session, or a new time, service or place, has a warning (time off, double booking, client away…)', shows: 'Claude saves nothing yet, tells you the warnings and asks if you want to save it anyway. Say yes and it’s saved, as when you click Book anyway in the app. If something new comes up in between, it asks again.' },
      { when: 'You want to save something the app never allows, such as a full room, a closed day or a client the therapist must not see', shows: 'It’s refused for Claude too. On a closed day, it can book the session as a holiday.' },
      { when: 'You ask how many hours there were last week', shows: 'The total for every session that matches, split into billable and non-billable, and the billable amount. Cancelled sessions count, as on Appointments.' },
      { when: 'You ask who cancelled last month, or who still has a free emergency cancellation', shows: 'The same as the Cancellations page: each session with its kind and what happened, and how many free ones each client has left.' },
      { when: 'You ask what is in a draft week', shows: 'Which sessions are still drafts and which are booked, what needs checking, and which ones will be saved as a holiday or time off. In a busy week Claude reads it a day at a time; you can also ask about one client or therapist. It can’t change, remove or publish a draft: do that on the Calendar.' },
      { when: 'It cancels a session', shows: 'The session’s status changes, and your cancellation rules apply. The session isn’t deleted.' },
      { when: 'It sets a last day, or puts a client on hold, while sessions are still planned', shows: 'Nothing is saved. Claude tells you how many sessions are planned.' },
      { when: 'It adds or changes a client’s time off', shows: 'It’s saved. Recurring sessions not made yet will show as cancelled. Sessions already booked then are kept and flagged, and Claude tells you how many.' },
      { when: 'It enters a therapist’s time off', shows: 'It waits for approval on the Time off page, like a request the therapist sends. You approve or decline it. If Claude changes the dates of approved time off, it needs approving again.' },
      { when: 'A therapist is away and you ask what still needs a decision', shows: 'Claude lists those sessions and who is free to cover each. Tell it what the family chose: cover at the same or another time, another day with their own therapist, or no cover. If the new session has a warning, Claude tells you and asks before it saves.' },
      { when: 'You ask who can take a session', shows: 'Claude lists every therapist for that day and time, best first, with what is in the way: time off, other hours, or the session they have then. It says when two clients could be a dyad. For a session that will repeat, ask who can take it every week: Claude tells sessions they have every week from one-offs.' },
      { when: 'It books or changes coverage', shows: 'It can set the session type and who is being covered. It can’t make a session Recurring: ask it to add a recurring session instead.' },
      { when: 'It adds or changes a recurring session', shows: 'It’s saved if there are no warnings. With warnings, or when sessions were already made from it, Claude tells you and asks first. Sessions already made stay as they are.' },
      { when: 'It changes when a client can come', shows: 'If a session ahead would no longer fit, nothing is saved and Claude tells you how many. Give it all the new days in one go.' },
      { when: 'It pauses, ends or removes a service a client takes', shows: 'If sessions of that service are still planned then, nothing is saved and Claude tells you how many. Cancel or move them first.' },
      { when: 'It changes a therapist’s hours', shows: 'The new week counts from the day you give, and earlier hours are kept. Sessions that fall outside it are kept and flagged, and Claude tells you how many. If the hours are locked, nothing is saved.' },
      { when: 'It changes the services a therapist offers, or from when until when', shows: 'If sessions of that service are planned on days they wouldn’t offer it, nothing is saved and Claude tells you how many. Move or cancel them first, or make the change in the app.' },
      { when: 'It changes a therapist’s weekly hours limits, where they work, booking status or the day they joined', shows: 'It’s saved. Sessions already booked are kept, and Claude tells you how many are now flagged because of where they work, their booking status or a date before they joined.' },
      { when: 'It adds a weekly goal for a discipline that already has one', shows: 'The current goal ends the day before the new one starts. No sessions change.' },
      { when: 'You ask it to change a therapist on a booked session, a whole series, a therapist’s last day, profile or login, a price, a setting or a user, or to approve time off', shows: 'It can’t. Do it in the app.' },
      { when: 'You tell it what happened, such as a family pausing', shows: 'It can look up the clinic’s Scheduling procedures to see what needs updating. It still asks before it saves anything.' },
      { when: 'You want time off removed', shows: 'Claude can change the dates but not remove it. Remove it in the app.' },
      { when: 'You want to know what it did', shows: 'Open the Audit log and look for the assistant’s account.' },
      { when: 'You want it to stop', shows: 'On Users, turn off the assistant’s account. It stops at once.' },
      { when: 'Claude suddenly can’t connect', shows: 'The key may have expired (90 days unless you chose otherwise). Make a new one and add the connector again.' },
      { when: 'You ticked something new for the Assistant role and Claude still can’t do it', shows: 'The key may be older than that permission. Make a new key.' },
    ],
  },
  {
    id: 'staff-email-invite',
    area: 'Staff',
    title: 'Save a staff email and invite later',
    summary:
      'Keep a staff member’s email on their profile without inviting them yet. When you’re ready, Invite now sends the invite to that address, and the account it makes is linked to them.',
    who: 'Owners and admins (Manage users)',
    needs: 'users.manage',
    steps: [
      {
        text: 'On Staff, click the staff member. In the Access section, click Add email.',
        shot: { src: 'staff-email-add.png', caption: 'No app account yet and no email saved.' },
      },
      {
        text: 'Type their email and click Save email. Nothing is sent: the email is only kept on the profile.',
        shot: { src: 'staff-email-form.png', caption: 'Saving keeps the email for later.' },
      },
      {
        text: 'When you’re ready, click Invite now. The form starts with the saved email; pick their access and click Send invite.',
        shot: { src: 'staff-email-invite.png', caption: 'The invite form, filled in from the saved email.' },
      },
    ],
    situations: [
      { when: 'You want to change or remove the email', shows: 'Click Change. Edit it, or empty the field and Save to remove it.' },
      { when: 'The address isn’t a full email', shows: '“Enter a full email address”, and Save is greyed out.' },
      { when: 'You send an invite to a different address', shows: 'That address becomes the saved email.' },
      { when: 'The role you pick can see something you can’t', shows: 'Send invite is greyed out and a line says why. Someone with that access has to send it.' },
      { when: 'The person already has an account', shows: 'The Access section shows the account instead: the saved email isn’t needed.' },
    ],
  },
  {
    id: 'profile-recurring',
    area: 'Scheduling',
    title: 'See a therapist’s or client’s usual week on their profile',
    summary: 'See one person’s recurring sessions as a list or as a week calendar, without leaving their profile.',
    who: 'Scheduling team, admins and owners (Plan schedules)',
    needs: 'schedule.plan',
    prereqs: [{ guide: 'standing-sessions', text: 'Their recurring sessions are entered: those are what show here.' }],
    steps: [
      {
        text: 'Open a therapist’s profile (Staff, then their name) and click Recurring sessions. Their usual week shows as a calendar: each weekday is a column, with no dates. Their working hours and location are written under each day, and the time they don’t work is hatched. Availability, above the calendar, opens the tab where the hours are changed.',
        shot: { src: 'recurring-therapist-week.png', caption: 'A therapist’s usual week. Hatched time is outside their working hours; a red outline is something to check.' },
      },
      {
        text: 'Click List to read the same sessions day by day, with anything to check written out. Click Calendar to go back. The app remembers which one you used.',
        shot: { src: 'recurring-therapist-list.png', caption: 'The same therapist’s recurring sessions as a list.' },
      },
      {
        text: 'For a client, open their profile and click Recurring sessions. It has the same Calendar and List. Add puts in a new one, and Show past, in List, brings back the ones that ended.',
        shot: { src: 'recurring-client-week.png', caption: 'A client’s usual week.' },
      },
      { text: 'Click a session to see its details, then Edit or Remove it.' },
    ],
    situations: [
      { when: 'The therapist has no weekly hours set', shows: 'Nothing is hatched, and a line above the calendar says no weekly hours are set.' },
      { when: 'Their hours change later, such as for a new term', shows: 'The calendar shows the hours in effect today, and says from which date the new ones start.' },
      { when: 'A recurring session hasn’t started yet, or has an end date', shows: 'It shows with From or Until. The total counts the ones that start later apart.' },
      { when: 'A recurring session has ended', shows: 'It isn’t shown. For a client, switch on Show past in List. For a therapist, find it on Weekly recurring sessions, under Ended.' },
      { when: 'You can’t plan schedules', shows: 'There is no Recurring sessions tab.' },
    ],
  },
  {
    id: 'standing-sessions',
    area: 'Scheduling',
    title: 'Work with recurring sessions',
    summary:
      'See every client’s regular sessions, every week or every 2 weeks, in one table, find the ones that need attention, and add, change, end or remove them, one at a time or several at once.',
    who: 'Scheduling team, admins and owners (Plan schedules)',
    needs: 'schedule.plan',
    steps: [
      {
        text: 'Open Weekly recurring sessions under Sessions in the menu. Current shows the sessions still running, To check the ones with a warning, Ended those with no date left. Narrow the list with Search, Filter and Group by.',
        shot: { src: 'standing-list.png', caption: 'Every client’s weekly sessions, with how many have a warning.' },
      },
      {
        text: 'To work through what needs attention, click Has warnings. The number on it is how many of the listed sessions have a warning; it follows the tab, Search and Filter. The Warnings column shows how many problems each one has and what they are.',
        shot: { src: 'standing-check.png', caption: 'Has warnings on: only the sessions with a warning.' },
      },
      {
        text: 'Click a row to see all its details. Edit changes it, Remove is for one entered by mistake, and Open the client’s recurring sessions goes to the client.',
        shot: { src: 'standing-pane.png', caption: 'A session that still needs a therapist assistant.' },
      },
      {
        text: 'Click New recurring session, pick the client, then the service, therapist, day, start, length (hours and minutes) and place, and click Add recurring session. Nothing is booked in Clockify.',
        shot: { src: 'standing-new.png', caption: 'A new weekly session for a client.' },
      },
      {
        text: 'For a session every other week, set Repeats to Every 2 weeks. First session decides which weeks it’s on: pick one of the two next dates, and check the next dates under it.',
        shot: { src: 'standing-two-weeks.png', caption: 'Every 2 weeks, with the date it starts on and the ones after.' },
      },
      {
        text: 'Changing a weekly session to every 2 weeks? When you save, the app lists what is already booked or drafted in the weeks off. Untick the ones the client is still coming to, then click Save and delete, or keep them all.',
        shot: { src: 'standing-weeks-off.png', caption: 'What is already planned in the weeks off.' },
      },
      {
        text: 'To change several at once, tick their rows, then click Edit sessions (or Remove).',
        shot: { src: 'standing-bulk-bar.png', caption: 'Two rows ticked.' },
      },
      {
        text: 'Switch on only what should change: therapist, location and room, or the Until date. Then click Update. To end sessions, set their Until date to the last day they happen.',
        shot: { src: 'standing-bulk-edit.png', caption: 'Setting an end date on two sessions.' },
      },
      {
        text: 'Beside the tabs, click By therapist or By client to see them as a usual week, with a row for each therapist or each client. List goes back. Key says what the colours and the red outline mean. It follows your tab, search and filters, and the page opens the same way next time. Click a session for its details.',
        shot: { src: 'recurring-by-client.png', caption: 'The clinic’s usual week, by client.' },
      },
      { text: 'The same week is on the Calendar, Staff view and Client view: change Booked sessions to Recurring sessions.' },
    ],
    situations: [
      { when: 'A therapist opens Weekly recurring sessions', shows: 'Only their own, to look at: they can’t change them, and warnings aren’t shown.' },
      { when: 'The schedule changed from a certain date', shows: 'Set an Until date on the old session and add a new one. Remove is only for mistakes.' },
      { when: 'A session has a warning', shows: 'It is listed under To check with the reason. It can still be saved.' },
      { when: 'Two clients come every 2 weeks at the same time, on opposite weeks', shows: 'No warning: the therapist has one of them each week. The Slot Finder shows the weeks between as free.' },
      { when: 'You keep a session in a week off', shows: 'It stays booked, with the warning “Its recurring session is every 2 weeks, and this is an off week” until it’s cancelled or deleted.' },
      { when: 'You change the day or time of one that is every 2 weeks', shows: 'It stays on the same weeks, unless you pick another First session.' },
      { when: 'A client isn’t listed in New recurring session', shows: 'They have no services taken. Add their services on the Clients page first.' },
      {
        when: 'The therapist you want isn’t in the list',
        shows: 'Once a service is picked, only therapists who offer it are listed. Press Show all therapists at the bottom of the list to pick a cover, or add the service to their Services offered on the Staff page.',
      },
      { when: 'You want the same list again later', shows: 'Set the filters, grouping and columns, then save them under Views. Export downloads the list to Excel if you may export data.' },
    ],
  },
  {
    id: 'recommend-draft',
    area: 'Scheduling',
    title: 'Let the app recommend changes to a draft week',
    summary:
      'Recommend looks at this week’s draft and works out up to three ways to fix it. The recurring sessions you agreed with families and therapists come first. Then sessions with a problem, such as a therapist on time off, and clients short of their weekly goal. You see every change first, and one click undoes it.',
    who: 'Scheduling team, admins and owners (Plan schedules)',
    needs: 'schedule.plan',
    prereqs: [
      { guide: 'standing-sessions', text: 'Recurring sessions, on each client’s Recurring sessions tab. They’re what the week should have, so they’re added first and stay where they are.' },
      { text: 'Therapists’ weekly hours and the services they offer, on their profiles. Without them a therapist is never suggested.' },
      { text: 'When each client can come, on their Availability tab. Without it, only another therapist at the same time is tried.' },
      { text: 'Weekly goals, on each client’s Goals and Services tab, to add sessions that are missing.' },
    ],
    steps: [
      {
        text: 'Open Calendar, Staff view or Client view, switch on Draft and go to the week. Click Recommend. For one person only, do the same on the Schedule tab of their profile.',
        shot: { src: 'recommend-bar.png', caption: 'Recommend, on the Draft week bar.' },
      },
      {
        text: 'Pick an option: Fewest changes, Familiar therapists or Even hours. Each says how many problems it solves, how many changes it makes and for how many families. Options that come to the same are shown once.',
        shot: { src: 'recommend-options.png', caption: 'The options, with every change of the one picked.' },
      },
      { text: 'Read the changes. What is new is in blue, with the reason under it. Still to check, at the bottom, lists what the option doesn’t solve and why: review those and fix them by hand.' },
      { text: 'Click Use this option. Only the draft changes: nothing goes to Clockify until you publish.' },
      {
        text: 'Changed your mind? Click Undo recommendation. The draft is as it was before.',
        shot: { src: 'recommend-undo.png', caption: 'Undo recommendation shows after you use an option.' },
      },
    ],
    situations: [
      { when: 'A session has no problem', shows: 'It’s never changed.' },
      { when: 'It says “Tell the family first”', shows: 'The client’s profile says the family wants notice before a change. Call them before you publish.' },
      { when: 'The week doesn’t have a recurring session', shows: 'It’s added first, marked Recurring session. If its therapist is away, the option suggests who covers it.' },
      { when: 'A recurring session and another session are at the same time', shows: 'The other one moves. If there’s no place for it, both are under Still to check.' },
      { when: 'A client is away', shows: 'Their recurring session stays, shown as cancelled. Nothing is made up on another day.' },
      { when: 'The family told you too late to cancel for free', shows: 'It’s under Still to check: you decide if it’s a late cancellation.' },
      { when: 'The service is paused or ended', shows: 'The session is marked Left out.' },
      { when: 'Only siblings’ pick-up or therapy days don’t fit', shows: 'The session isn’t changed. It keeps its warning and is always under Still to check, so you can fix it by hand.' },
      { when: 'Only certain therapists may see the client and none is free', shows: 'Nobody else is suggested. It’s under Still to check, so you can tell the family.' },
      { when: 'A supervisor sits in on an ABA session', shows: 'That’s fine: no warning, and it stays. Supervision isn’t added for a weekly goal: supervisors record it as they do it.' },
      { when: 'A therapist is away and nobody else can take the session', shows: 'It’s under Still to check. If someone is free for the same therapy somewhere else then, such as at the clinic instead of at home, it says who: ask the family first. Nothing is changed by itself.' },
      { when: 'A client has two therapists at once for another reason', shows: 'Neither is moved. Both are under Still to check.' },
      { when: 'The schedule changed while you were looking', shows: 'The option isn’t used. New options are worked out, with a message.' },
      { when: 'You changed or published one of the sessions before you undo', shows: 'That one stays as it is now, and the message says how many. The others go back.' },
      { when: 'You used more than one recommendation', shows: 'Undo takes back the newest first. Click it again for the one before.' },
    ],
  },
  {
    id: 'publish-one-by-one',
    area: 'Scheduling',
    title: 'Plan and publish a week one person at a time',
    summary:
      'You don’t have to finish the whole week before anything goes to Clockify. Look over one therapist or one client, publish only their sessions, then go on to the next. Everyone else stays in the draft.',
    who: 'Scheduling team, admins and owners (Plan schedules; publishing also needs Publish weeks to Clockify)',
    needs: 'schedule.plan',
    prereqs: [{ text: 'Recurring sessions, on each client’s Recurring sessions tab: a draft is usually built from them.' }],
    steps: [
      {
        text: 'Open Calendar, Staff view or Client view, switch on Draft and go to the week. If it has no draft yet, click New draft. The Draft week bar shows how many sessions are still a draft and how many are published.',
        shot: { src: 'one-by-one-bar.png', caption: 'The Draft week bar, with some people published already.' },
      },
      {
        text: 'Click Publish one by one. Everyone with sessions still in the draft is listed: choose Therapists or Clients. Click a name to see their sessions, with anything to check in red.',
        shot: { src: 'one-by-one-list.png', caption: 'One therapist’s sessions, before publishing.' },
      },
      { text: 'Click Publish … sessions to Clockify. Only theirs are created, and they leave the list. Go on with the next person, now or another day.' },
      {
        text: 'You can also do it from a profile: on the Schedule tab, switch on Draft, check their week and click Publish.',
        shot: { src: 'one-by-one-profile.png', caption: 'Publishing one client from their profile.' },
      },
      {
        text: 'To plan only one person, click New draft on their profile and keep Only this client (or therapist). Later, Add missing recurring adds the others: from a profile only that person, from the Calendar everyone.',
        shot: { src: 'one-by-one-new.png', caption: 'A draft with only one client’s sessions.' },
      },
    ],
    situations: [
      { when: 'You publish a therapist, then one of their clients', shows: 'Only the client’s sessions with other therapists are left to publish. Nothing is created twice.' },
      { when: 'A session can’t be created, for example because the clinic is closed that day, it’s after the client’s last day, or the client is on hold', shows: 'It stays in the draft with the reason in red. Fix or remove it, then publish that person again.' },
      { when: 'Everyone is published', shows: 'The week changes to Published by itself. Mark ready and Publish week are still there for doing the rest in one go.' },
      { when: 'You discard the draft after publishing some people', shows: 'Only what isn’t in Clockify is thrown away. The published sessions stay.' },
      { when: 'Make sessions ahead runs while the week is a draft', shows: 'It adds missing recurring sessions to your draft and books nothing. That goes for everyone, also when you started the draft for one person.' },
      { when: 'You removed a recurring session from the draft and want it back', shows: 'Click Add missing recurring. On a profile it brings back that person’s, and in the Calendar everyone’s, whoever removed them. The message says how many.' },
    ],
  },
  {
    id: 'draft-on-profile',
    area: 'Scheduling',
    title: 'See and change the draft on a client or staff profile',
    summary:
      'The Schedule tab on a client’s or therapist’s profile can show their sessions in the week’s draft together with what is already booked, so you can plan one person’s week without leaving their profile.',
    who: 'Scheduling team, admins and owners (Plan schedules)',
    needs: 'schedule.plan',
    steps: [
      {
        text: 'Open the profile, go to the Schedule tab and switch on Draft. Pick the week with the arrows. Draft sessions have a dashed blue outline, and a red one if there is something to check. The Draft week bar counts this person’s draft sessions.',
        shot: { src: 'draft-profile.png', caption: 'A client’s Schedule tab with Draft switched on.' },
      },
      {
        text: 'Drag a draft session to another time or day, or drag its top or bottom edge to change how long it is. You can also click it to change its therapist, day, time, length or room, or to remove it. The form opens beside the calendar: click Save to keep the change, or Cancel to put it back. Just this week changes only the draft. From now on also changes their recurring session.',
        shot: { src: 'draft-profile-session.png', caption: 'Changing one draft session.' },
      },
      { text: 'To add a session, click an empty time in the calendar or Add session. The client or therapist is already filled in.' },
      { text: 'Press Next in the top bar to go to the next person. The tab, the week and Draft stay as they are.' },
      { text: 'When their week is right, click Publish to create only their sessions in Clockify. To publish everyone in one go, click Whole clinic’s draft to open the Calendar, go to that week, then mark it ready and publish it there.' },
    ],
    situations: [
      { when: 'The week has no draft yet', shows: '“No draft for this week yet” and New draft. Choose only this person’s sessions, or everyone at the clinic.' },
      { when: 'The week is marked ready', shows: 'The draft sessions show and can be published, but can’t be changed. Move the week back to draft in the Staff or Client view first.' },
      { when: 'You look at Month or Agenda', shows: '“Drafts show in the Day and Week views” with a button to go to Week.' },
      { when: 'The therapist or the client is away', shows: 'The session shows the status it gets when it’s published: Therapist time off (sick leave: Therapist Cancellation), or Cancelled. Click it to see why, under Status when published.' },
      { when: 'You give a draft session to another therapist', shows: 'It leaves this therapist’s profile and shows on the other one’s.' },
      { when: 'You can’t plan schedules', shows: 'No Draft switch. Therapists never see drafts.' },
    ],
  },
  {
    id: 'make-sessions-ahead',
    area: 'Scheduling',
    title: 'Have each week’s sessions made ahead, and handle changes as they come in',
    summary:
      'Every Sunday the app creates the coming weeks’ sessions in Clockify from each client’s recurring sessions, five weeks ahead by default. When a cancellation, a day off or a note arrives by email, change that session straight away: there is nothing to remember until the week is planned.',
    who: 'Owners and admins switch it on; the scheduling team works with the sessions it makes',
    needs: 'schedule.plan',
    prereqs: [
      { guide: 'standing-sessions', text: 'Check the recurring sessions first: the job copies them into Clockify exactly as they are.' },
      { guide: 'client-start-date', text: 'Give new clients a start date, so nothing is made for them before they begin.' },
    ],
    steps: [
      {
        text: 'Open Settings, then Organization → Scheduled jobs. Switch on Make sessions ahead and confirm. It ships switched off.',
        shot: { src: 'jobs-turn-on.png', caption: 'Turning on Make sessions ahead asks to confirm.' },
      },
      {
        text: 'How far ahead is a clinic setting: Settings → Configuration → Scheduling rules → Weeks of sessions ahead (5 unless you change it).',
        shot: { src: 'weeks-ahead-setting.png', caption: 'Weeks of sessions ahead.' },
      },
      {
        text: 'The job runs on the day and time under Schedule (Sunday, 1:00 AM unless you change it). Run now does it straight away. Last run says what it did: weeks, sessions created, sessions already in Clockify (linked), failures and how many have warnings.',
        shot: { src: 'jobs-auto-sessions.png', caption: 'After a run: 5 weeks, 124 created, 38 with warnings.' },
      },
      {
        text: 'Click “with warnings” to list the next 12 weeks’ sessions that have a problem, such as time off, a double booking or a closed day. Or open Appointments, pick the dates and click Has warnings. The number on it is how many of the listed sessions have a problem, and it follows the dates, Search and Filter. The Warnings column says what each one is.',
        shot: { src: 'appointments-has-warnings.png', caption: 'Appointments with Has warnings on.' },
      },
      {
        text: 'Click a session to see its Warnings. Fix the cause or change the session (Edit, change the status, or Delete) and the warning goes. Do the same whenever an email asks for a change: the app asks whether the change is for this session only, the ones after it, or ones you pick.',
        shot: { src: 'session-warnings.png', caption: 'A session after the therapist’s last day.' },
      },
    ],
    situations: [
      { when: 'A new recurring session is added after the weeks were made', shows: 'The next run adds it to every week that’s already made, and creates it in Clockify.' },
      { when: 'You deleted or cancelled a session the job made', shows: 'It never comes back: the job remembers every session it made, even one you removed.' },
      { when: 'A session was already in Clockify (for example a weekly series)', shows: 'It isn’t created twice; it counts as linked.' },
      { when: 'The therapist is on approved time off', shows: 'The session is made with the status “Therapist time off” (sick leave: “Therapist Cancellation”), not billed, so you can decide who covers it (Settings → Mark sessions during time off). If Clockify can’t be reached, it stays a draft and the next run makes it.' },
      { when: 'A day is a clinic holiday', shows: 'The session is made with the holiday status, not billed, and the therapist is free. If the holiday is removed later, change its status to have it after all.' },
      { when: 'The client is away', shows: 'The session is made as cancelled by the client: not billed, and the therapist is free. With less notice than your cancellation policy asks, it’s a normal session with a warning, and you decide.' },
      { when: 'A client is on hold, stopped, past their last day or before their start date', shows: 'Nothing is made for them on those days. A draft made before their last day was entered, or before they were put on hold, isn’t published either.' },
      { when: 'You are planning a week yourself as a draft', shows: 'The job only adds the missing recurring sessions to your draft and leaves publishing to you. A week you marked ready is left alone.' },
      { when: 'A session has a problem', shows: 'It is created anyway, with its warnings on the session, so you can fix it later.' },
      { when: 'A group repeats every week', shows: 'Its coming dates are added in the same run, and booked once somebody has booked the group (see Run a group every week).' },
    ],
  },
  {
    id: 'upcoming-warnings',
    area: 'Scheduling',
    title: 'Check and fix a person’s upcoming appointments',
    summary:
      'The Overview of every client and therapist lists their coming appointments that have a problem, such as time off, a double booking or a closed day. Open one, fix it, and it leaves the list. Owners and admins choose which checks give a warning.',
    who: 'Scheduling team, admins and owners',
    needs: 'schedule.plan',
    steps: [
      {
        text: 'Open a client or a staff profile. On Overview, Upcoming appointment warnings lists the appointments to check, soonest first, with the reason in red.',
        shot: { src: 'upcoming-warnings-card.png', caption: 'A therapist’s appointments that need a look.' },
      },
      {
        text: 'Click an appointment to see its details and all its warnings beside the page.',
        shot: { src: 'upcoming-warnings-details.png', caption: 'The appointment’s details, opened from the list.' },
      },
      {
        text: 'Click Edit to change the date, time, therapist, location or room, then save. The list is checked again: once the problem is gone the appointment leaves it.',
        shot: { src: 'upcoming-warnings-edit.png', caption: 'Edit appointment, opened from the list.' },
      },
      {
        text: 'Owners and admins: choose the checks in Settings → Configuration → Scheduling rules, under Appointment warnings. Switch off a check the clinic doesn’t use, and set how many weeks ahead the list looks.',
        shot: { src: 'upcoming-warnings-settings.png', caption: 'Which checks give a warning.' },
      },
      {
        text: 'Under Limits and reminders on the same page, set the goal tolerance, proposal check weeks, and how early you’re told about a paused service, a last day or hours running out.',
        shot: { src: 'limits-reminders-settings.png', caption: 'Limits and reminders.' },
      },
    ],
    situations: [
      { when: 'Nothing is wrong', shows: '“Nothing to check in the next 4 weeks.”' },
      { when: 'There are more than five', shows: 'The first five, then Show all.' },
      { when: 'A check is switched off', shows: 'That warning goes everywhere: booking, calendars, drafts, recurring sessions and this list. The Slot Finder still looks for therapists who work then.' },
      { when: 'A double booking, approved time off, a last day, a paused service, a full room or a holiday', shows: 'Always checked. These can’t be switched off here. Only the accounts under Group program accounts may have several clients at once.' },
      { when: 'You can’t plan schedules', shows: 'The list isn’t on the profile.' },
    ],
  },
  {
    id: 'edit-made-sessions',
    area: 'Scheduling',
    title: 'Change one session, the ones after it, or the ones you pick',
    summary:
      'Sessions made ahead from a recurring session belong together. When you change or delete one, the app asks how far the change goes: this event, this and following events (which also changes the recurring session), all events, or the ones you tick.',
    who: 'Scheduling team, admins and owners (Plan schedules and edit appointments)',
    needs: 'schedule.plan',
    prereqs: [{ guide: 'make-sessions-ahead', text: 'This applies to sessions the weekly job made from recurring sessions.' }],
    steps: [
      {
        text: 'Open the session, click Edit and make the change: day, time, length, service, location, room, status or therapist. Click Save. For a session made from a recurring session the app asks which events to change (see “Repeat a session every week, and change or delete the series” for the dialog and the check under it).',
        shot: { src: 'recurring-dialog.png', caption: 'This event, This and following events, All events, or Selected appointments.' },
      },
      {
        text: 'This event changes just this one: right for a one-off cancellation or a day off. This and following events changes every later session already made and the client’s recurring session from this date, so the weeks not made yet follow too: right when a therapist leaves or a time changes for good. All events also reaches the earlier ones still to come, and changes the recurring session from today.',
      },
      {
        text: 'Selected appointments lists the dates still to come; tick the ones to change (for example the weeks a therapist is away), and the same change is made to each. The recurring session stays as it is.',
        shot: { src: 'recurring-choose.png', caption: 'Two sessions ticked.' },
      },
      {
        text: 'Deleting asks the same question. This and following events ends the recurring session from this date, All events from today, so nothing is made for those weeks again.',
      },
      {
        text: 'When you change a recurring session itself (on Weekly recurring sessions or the client’s Recurring sessions tab), the app offers to change the sessions already made to match. Untick any to leave, then Change them, or Leave them.',
        shot: { src: 'standing-made-prompt.png', caption: 'A new start time, offered for the four weeks already made.' },
      },
    ],
    situations: [
      { when: 'You change the therapist', shows: 'Clockify can’t move a session to someone else, so the app creates it for the new therapist and deletes the old one. It needs the rights to book and delete sessions.' },
      { when: 'One session can’t be changed in Clockify', shows: 'The others still change; the message says how many failed and why.' },
      { when: 'The session wasn’t made from a recurring session', shows: 'No question: only that session changes, as before.' },
      { when: 'You change the status of several sessions', shows: 'Each goes through the cancellation policy, as if you had changed them one by one.' },
      { when: 'You can’t plan schedules', shows: 'No question: your change reaches only this session.' },
    ],
  },
  {
    id: 'totals-and-hidden-amounts',
    area: 'Calendar and sessions',
    title: 'See billable hours, and hide amounts while you share your screen',
    summary:
      'Appointments shows the hours of the sessions you picked, split into billable and non-billable, and what they come to. When other people can see your screen, one button hides every dollar value in the app.',
    who: 'Totals: everyone who sees sessions. Amounts and the hide button: people who can see dollar values',
    needs: ['appointments.read', 'appointments.read_own'],
    steps: [
      {
        text: 'Open Appointments and pick the dates, for example Last week. The bar under the sessions shows the Total, Billable and Non-billable hours and the Amount. It counts every session that matches, not just the ones on this page.',
        shot: { src: 'appointments-totals.png', caption: 'The totals for this week, under the sessions.' },
      },
      {
        text: 'Narrow it down with the search box, the Billable and Non-billable tabs or Filter, for example to one therapist. The totals follow.',
      },
      {
        text: 'Before you share your screen, click the eye at the top (or press Shift+H). On a phone, tap More, then your name, and choose Hide amounts.',
        shot: { src: 'amounts-hidden.png', caption: 'The crossed-out eye means amounts are hidden.' },
      },
      {
        text: 'Every dollar value now shows as dots, on every page: sessions, rates on Services and a client’s Billing tab. Click the eye again to show them.',
        shot: { src: 'amounts-hidden-services.png', caption: 'Services with the rates hidden.' },
      },
    ],
    situations: [
      { when: 'You reload the page, open another tab or come back tomorrow', shows: 'Amounts stay hidden in this browser until you show them again.' },
      { when: 'You compare the totals with Clockify', shows: 'Pick the same dates and they should match Clockify’s detailed report after the latest sync. Cancelled sessions count in both.' },
      { when: 'You can’t see dollar values', shows: 'No Amount and no eye button. There is nothing to hide.' },
      { when: 'You can’t see what is billable', shows: 'Only the Total hours.' },
      { when: 'You export to Excel while amounts are hidden', shows: 'The file still has the amounts. Don’t open it while you share your screen.' },
      { when: 'Someone typed an amount in a note or a chat message', shows: 'It isn’t hidden: only the app’s own amounts and Ask VitalHIS answers are.' },
    ],
  },
  {
    id: 'amounts-check',
    area: 'Calendar and sessions',
    title: 'Check that VitalHIS and Clockify agree on the amounts',
    summary:
      'VitalHIS works out what each session costs from its own copy of the prices. The Amounts check compares that with Clockify, week by week, and says why a session differs. When several weeks in a row match, VitalHIS is ready to take over the amounts.',
    who: 'People who can see dollar values and everyone’s sessions',
    needs: 'billing.read',
    prereqs: [{ text: 'Every client needs a price group, on the Billing tab of their profile. Services shows how many have none, and can assign them for you.' }],
    steps: [
      {
        text: 'Open Amounts check under Billing in the menu. Each line is a week, Monday to Sunday, with the total in Clockify and in VitalHIS. All match means every session has the same amount.',
        shot: { src: 'amounts-check-weeks.png', caption: 'The last eight weeks, with the sessions to check.' },
      },
      {
        text: 'Click a week. The sessions that differ are listed under it, grouped by the reason, with what usually fixes it. Click a session for its details, or the arrow for the client’s profile.',
        shot: { src: 'amounts-check-differences.png', caption: 'Sessions that differ, and why.' },
      },
      {
        text: 'Fix the cause: the client’s price group or the session in VitalHIS, or the price in Clockify. After the next sync, the week is compared again.',
      },
      {
        text: 'Owners and admins: what a late cancellation costs is in Settings → Cancellations, under Late cancellation charge. It starts at 50% of the normal price, for every service.',
        shot: { src: 'amounts-check-late-percent.png', caption: 'The late cancellation charge in Settings.' },
      },
    ],
    situations: [
      { when: 'It says No price group or No price for this service', shows: 'VitalHIS has no price for the session, so it’s left out of the VitalHIS total until that’s fixed.' },
      { when: 'It says Late, charged in full', shows: 'The session has a late cancellation status but is still on its normal service, so Clockify charges the full price.' },
      { when: 'It says Different price', shows: 'Both prices per hour, side by side. The client may be on the wrong price group, or the price was changed in one place only.' },
      { when: 'A price changes in Clockify', shows: 'The new price counts from the day the sync sees it. Earlier sessions keep the old one. The Rates list on a service’s details says since when.' },
      { when: 'A week says some sessions are waiting', shows: 'They were just booked or changed in VitalHIS. They’re compared after the next sync.' },
      { when: 'You book a session', shows: 'Its amount shows straight away, from VitalHIS’s price. The next sync replaces it with Clockify’s.' },
      { when: 'You hide amounts', shows: 'The totals and prices turn into dots. The number of sessions to check stays.' },
    ],
  },
  {
    id: 'invoices',
    area: 'Calendar and sessions',
    title: 'Invoice a week’s sessions through Square',
    summary:
      'VitalHIS turns a week’s billable sessions into one invoice per client and therapy. You check them, make them as drafts in Square, and send them. Families get nothing until you press Send.',
    who: 'People who can see invoices. Making and sending are separate permissions',
    needs: 'invoices.read',
    prereqs: [
      { text: 'Square must be connected by whoever runs the server. Until then you can look at the invoices, but not make them.' },
      { guide: 'amounts-check', text: 'Invoices use each session’s price, so clear the sessions with no price first.' },
    ],
    steps: [
      {
        text: 'Open Invoices under Billing in the menu. It starts on last week; the arrows go to another one. The first time, click Link clients, check the Square customer beside each client, pick the missing ones, and Save. You do this once per client.',
        shot: { src: 'invoices-link.png', caption: 'Customers with the same name are filled in for you to check.' },
      },
      {
        text: 'Go through Review first, if it’s there. These sessions aren’t confirmed yet, or their status doesn’t match the service. Click Open, then Edit, and set the right Status or Service. After saving, the session moves to the right list.',
        shot: { src: 'invoices-review.png', caption: 'Sessions that are on no invoice until someone decides.' },
      },
      {
        text: 'Look through Ready to invoice. Click a line to see what the family will read and the sessions behind it. Red has to be fixed first. Amber can be fine: tick the invoice yourself to accept it.',
        shot: { src: 'invoices-ready.png', caption: 'A week ready to invoice, with one invoice opened.' },
      },
      { text: 'Click Make drafts and confirm. The drafts are now in Square, and nobody has been emailed.' },
      {
        text: 'Late cancellations and no-shows have their own list. Tick the ones to charge and make those drafts too. They go on a separate invoice that calls them a fee, never on the therapy invoice. If it says Free one not used, the client still has their free late cancellation that month: open the session and set its status to Free Emergency Cancellation to use it.',
        shot: { src: 'invoices-late-fees.png', caption: 'A late cancellation is charged as a fee, at half the price.' },
      },
      {
        text: 'Tick the drafts under Made in VitalHIS, or Tick all drafts, and click Send. Square emails them to the families.',
        shot: { src: 'invoices-send.png', caption: 'The last question before families are emailed.' },
      },
      { text: 'Later, click Update from Square to see what was paid. Drafts and unpaid shows every week’s open invoices, with the overdue ones marked.' },
      {
        text: 'Owners and admins: titles, due days, rounding, and what each service is called on an invoice are in Settings → Invoices. Put the supervisor’s name and registration number in each group’s Text on the invoice. Nothing changes until you click Save changes at the top.',
        shot: { src: 'invoices-settings.png', caption: 'Each group is one invoice, with its services and their names.' },
      },
      {
        text: 'What is billed, on the same page, shows what each Session Status does to an invoice. The statuses are changed in Settings → Cancellations and Clockify names.',
        shot: { src: 'invoices-billed.png', caption: 'The Session Status decides what is billed.' },
      },
    ],
    situations: [
      { when: 'A session used the free emergency cancellation, or its status is More than 24hr Notice, Therapist Cancellation, Therapist time off or Holiday', shows: 'It’s never invoiced, even when it’s marked billable. It’s listed under Not on an invoice.' },
      { when: 'A session’s status is To Be Confirmed', shows: 'It waits under Review first. The client’s other sessions can be invoiced meanwhile; if you confirm it later, it goes on a second invoice.' },
      { when: 'A session has no status', shows: 'It counts as completed and is billed. On a cancellation fee service it goes on the late fee invoice.' },
      { when: 'A session is shorter or longer than a quarter of an hour', shows: 'Its time is rounded to the nearest 15 minutes on the invoice. The session keeps its real time.' },
      { when: 'The family needs the invoice for government funding', shows: 'Use the therapy invoice: it lists only therapy that took place. The late fee invoice says that no therapy was provided.' },
      { when: 'It says Possible duplicate', shows: 'Two sessions of the same service overlap. Make one non-billable, or tick the invoice if both are right.' },
      { when: 'It says In Square, with an amount', shows: 'An invoice for that week was already made outside VitalHIS, for example by the local invoicing app. VitalHIS won’t make a second one.' },
      { when: 'A session changes after its invoice was made', shows: 'The invoice says a session changed and keeps the old hours. Cancel it and make it again to bill the new ones.' },
      { when: 'You cancel an invoice', shows: 'A draft is deleted in Square, and a sent one can’t be paid any more. The sessions go back to Ready to invoice. A paid one has to be refunded in Square.' },
      { when: 'It says Not finished', shows: 'Square didn’t answer. Choose Try again in the invoice’s menu: it can’t be made twice.' },
      { when: 'A billable session isn’t listed', shows: 'Look under Not on an invoice at the bottom: it says why.' },
    ],
  },
  {
    id: 'my-calendar',
    area: 'Calendar and sessions',
    title: 'See your own sessions on My calendar',
    summary:
      'Therapists open Calendar and see only their own sessions: who, when, where, and what comes next. There is nothing to look up first.',
    who: 'Therapists (accounts that see only their own sessions)',
    needs: ['appointments.read_own', 'users.manage'],
    prereqs: [{ text: 'Your account must be linked to your name in Clockify. An owner or admin does this on your staff profile.' }],
    steps: [
      {
        text: 'Open Calendar in the menu. It opens on this week, on the hours you have sessions; Full day shows the rest of the day. Each card shows the start and end time, how long it lasts, the client, the service and the room. Each day says how many sessions you have and for how long.',
        shot: { src: 'my-calendar-week.png', caption: 'A therapist’s week.' },
      },
      {
        text: 'Look at the line above the calendar for the session you are in now and the next one. Click a name to open it.',
        shot: { src: 'my-calendar-next.png', caption: 'The next session, with two clients.' },
      },
      {
        text: 'Click a session for its details: location, room, status and conversations about it.',
        shot: { src: 'my-calendar-details.png', caption: 'The details of a session.' },
      },
      {
        text: 'Pick Day, Week, Month or Agenda at the top right. Agenda is a plain list of the month. The app remembers your choice. The arrows and Today move through the dates.',
        shot: { src: 'my-calendar-agenda.png', caption: 'Agenda: the month as a list.' },
      },
      {
        text: 'For the sessions you have every week, open Weekly recurring sessions under Sessions in the menu. Calendar shows them as a usual week, with no dates; List shows them day by day. You can look but not change them: ask the scheduling team. My calendar shows the same when you change Booked sessions to Recurring sessions.',
        shot: { src: 'my-recurring.png', caption: 'A therapist’s usual week.' },
      },
    ],
    situations: [
      { when: 'Several clients at the same time', shows: 'Their cards are listed under each other when side by side would cut the names short. Each one says its own time.' },
      { when: 'Hours outside your weekly hours', shows: 'Grey hatching, and “Not working” on days you don’t work. Your time off is a red band, or amber while it waits for an answer.' },
      { when: 'A session has a red outline', shows: 'It is in your time off, outside your hours or at a location you don’t work at that day. Hover it to see why, and tell the scheduling team.' },
      { when: 'A session is cancelled', shows: 'It stays on the calendar, crossed out and marked Cancelled. It is never shown as the next one.' },
      { when: 'Nothing is left this week', shows: '“No more sessions this week”, with a link to the next one.' },
      { when: 'You only want to see some of your sessions', shows: 'Click Filter: by client, status, location and more. It lists what your own sessions have on any date, and the clients you see in the dates on screen.' },
      { when: 'The page says your account isn’t linked to Clockify yet', shows: 'No sessions. Ask an owner or admin to link it.' },
    ],
  },
  {
    id: 'recurring-appointments',
    area: 'Calendar and sessions',
    title: 'Repeat a session, and change or delete the series',
    summary:
      'A session that repeats, every week or every 2 weeks, is a recurring session: the app books it for the coming weeks and keeps adding more. Its sessions show a repeat symbol after the client’s name. When you edit or delete one, the app asks whether it’s for this event, this and following events, all events, or the appointments you select, and checks the sessions it reaches before you save.',
    who: 'Scheduling team, admins and owners (Plan schedules, with the right to book, edit or delete sessions)',
    needs: 'schedule.plan',
    prereqs: [{ guide: 'make-sessions-ahead', text: 'Make sessions ahead must be switched on for the later weeks to be booked by themselves.' }],
    steps: [
      {
        text: 'To book a session that repeats, open New session, fill it in and switch on Repeats. Pick every week or every 2 weeks (counted from the week of Starts on), the days, and whether it keeps going or ends. Each day becomes a recurring session; the first weeks are booked now and Make sessions ahead adds the rest.',
        shot: { src: 'repeat-weekly.png', caption: 'Repeats in New session.' },
      },
      {
        text: 'To make a session you already have repeat, open it and click Add to recurring sessions. The button is there on every client session that isn’t part of one yet.',
        shot: { src: 'add-standing-button.png', caption: 'A one-off session.' },
      },
      {
        text: 'Check what will repeat and how often, which booked appointments join it and what to look at in the coming weeks. Add an Until date if it should stop. Then click Add.',
        shot: { src: 'add-standing-dialog.png', caption: 'The confirmation, with one thing to check.' },
      },
      {
        text: 'Find the series on Appointments: a small repeat symbol after the client’s name means the session is part of a recurring series. Hover it to see what it means.',
        shot: { src: 'recurring-table.png', caption: 'The repeat symbol after the client’s name.' },
      },
      {
        text: 'On the Calendar the same symbol is in the top right corner of the session. Very narrow cards in the Schedule leave it out: hover one to see “Repeats”.',
        shot: { src: 'recurring-calendar.png', caption: 'Staff view: weekly sessions with the repeat symbol.' },
      },
      {
        text: 'Open a session. The details say “Part of a recurring session”.',
        shot: { src: 'recurring-details.png', caption: 'The session details of one occurrence.' },
      },
      {
        text: 'On a phone the symbol is on each session card too, and the question below opens full width.',
        shot: { src: 'recurring-phone.png', caption: 'A session of a series on a phone.' },
      },
      {
        text: 'Click Edit, make the change (for example a new start time) and click Save changes. The app asks “Edit recurring appointment”: This event (only this occurrence, the default), This and following events, All events, or Selected appointments.',
        shot: { src: 'recurring-dialog.png', caption: 'This and following events: the dialog says how many sessions will be changed.' },
      },
      {
        text: 'Under the choices the app says how many sessions will be changed and calls out the risky ones: inside the notice hours (a late change for the family), locked in Clockify, or on a day the clinic is closed (those two are refused). Click Continue to save, or Cancel to go back to the form.',
        shot: { src: 'recurring-risky.png', caption: 'All events: tomorrow’s session is inside the 24-hour notice.' },
      },
      {
        text: 'Deleting asks the same question, with the same check. Tick “I understand…” and click Delete sessions.',
        shot: { src: 'recurring-delete.png', caption: 'Deleting this and the following events.' },
      },
      {
        text: 'Selected appointments lists the dates still to come; tick the ones to change or delete. The same change (time, therapist, room…) is made to each.',
        shot: { src: 'recurring-choose.png', caption: 'Two occurrences ticked.' },
      },
    ],
    situations: [
      { when: 'A session has already happened', shows: 'It is never changed by This and following events or All events. Only the session you opened changes if it is in the past.' },
      { when: 'You move one session to another day', shows: 'Every other session of the series moves by the same number of days, each in its own week (a Tuesday and Thursday series moved one day becomes Wednesday and Friday).' },
      { when: 'One session can’t be changed in Clockify', shows: 'The others still change; the message says how many failed and why, for example “6 sessions changed, 1 failed: locked in Clockify.”' },
      { when: 'You change the therapist', shows: 'Each session is created again for the new therapist and the old one deleted; it stays in the series. It needs the rights to book and delete sessions.' },
      { when: 'You move the session to another client', shows: 'No question: only this session changes.' },
      { when: 'You leave a date out when booking', shows: 'It stays out: the weekly job never makes it.' },
      { when: 'The client already has that recurring session', shows: 'The appointment joins it; no second one is made.' },
      { when: 'Make sessions ahead is switched off', shows: 'The form and the pop-up warn that later weeks won’t be booked until it is switched on.' },
      { when: 'The client doesn’t take the service, or a rule forbids the therapist', shows: 'The pop-up says why, and nothing is added.' },
      { when: 'You can’t plan schedules', shows: 'You can book and change single sessions, but not repeat them or add them to recurring sessions.' },
      { when: 'You change a series', shows: 'This and following events also changes the recurring session from this date, All events from today, so the weeks not made yet follow. You need Plan schedules to see the question.' },
    ],
  },
  {
    id: 'scheduled-jobs',
    area: 'Admin',
    title: 'See and change what the app does by itself',
    summary:
      'Scheduled jobs lists the work the app does on its own: making sessions ahead, bringing in Clockify, and acting on last days. Each can be switched off, given another time, or run now.',
    who: 'Owners and admins',
    needs: 'settings.access',
    steps: [
      {
        text: 'Open Settings, then Organization → Scheduled jobs. Each job says what it does, when it runs, when it runs next and how its last run went. Recent runs lists the last ten.',
        shot: { src: 'jobs-auto-sessions.png', caption: 'The Make sessions ahead job.' },
      },
      {
        text: 'To change when a job runs, pick a new day, time or interval under Schedule and click Save schedule. The switch turns a job on or off at once; two of them ask to confirm first.',
        shot: { src: 'jobs-turn-on.png', caption: 'The confirmation before turning on Make sessions ahead.' },
      },
    ],
    situations: [
      { when: 'You switch off Last days', shows: 'It asks to confirm: until it runs again, staff and clients past their last day keep their access and status.' },
      { when: 'Clockify isn’t connected on the server', shows: 'Clockify sync says so and can’t be run or scheduled. Make sessions ahead makes drafts only.' },
      { when: 'A run failed', shows: 'Failed beside it, with a short reason code. The next run tries again.' },
      { when: 'You aren’t an owner or admin', shows: 'Settings isn’t in your menu.' },
    ],
  },
  {
    id: 'programs',
    area: 'Scheduling',
    title: 'Run a camp or event',
    summary:
      'Plan a camp or multi-day program (its days, therapists and clients) in one place, then book therapist hours and regular client sessions in Clockify. For a group that repeats every week, see Run a group every week.',
    who: 'Scheduling team, admins and owners (Plan schedules); therapists see their own days',
    needs: 'schedule.plan',
    prereqs: [
      { text: 'The program’s shared project and service must already exist in Clockify.' },
    ],
    steps: [
      {
        text: 'Open Programs & events under Sessions in the menu to see each program’s dates, day, therapist and client counts, and booking status. Click New program to start one.',
        shot: { src: 'programs-list.png', caption: 'The Programs & events list: a weekly group and a camp, with booking status.' },
      },
      {
        text: 'Give it a name, leave When it runs on On set dates, and pick the shared Clockify project, service, location and room (you can also set or change these later). Click Create program.',
        shot: { src: 'programs-new.png', caption: 'New program form with shared Clockify project, service and place.' },
      },
      {
        text: 'Click Add days, pick the dates and the start and end time they share, then adjust any day’s time or optional label afterwards. Use Add therapist on a day and Copy therapists to… to fill the other days.',
        shot: { src: 'programs-days.png', caption: 'Program days with times, labels, therapists and Copy therapists to….' },
      },
      {
        text: 'Click Add clients, choose Prepaid or Regular session for each client (nothing is chosen for you), and tick the days they come. Regular session clients also need a service and therapist for each ticked day, then click Save.',
        shot: { src: 'programs-clients.png', caption: 'Clients with Prepaid or Regular session chosen, ticked days and session details.' },
      },
      {
        text: 'Click Book in Clockify, check the counts (therapist entries to create, prepaid not billed, and regular sessions with billable hours), and click Book in Clockify to confirm.',
        shot: { src: 'programs-book.png', caption: 'Booking preview showing therapist entries, prepaid count and regular sessions.' },
      },
      {
        text: 'Booked rows show a Booked badge and are locked against changes. Clicking Book in Clockify again later skips what is already booked and only adds what is missing.',
        shot: { src: 'programs-booked.png', caption: 'Booked therapist and regular client rows marked and locked.' },
      },
      {
        text: 'Therapists see only the programs and days they are assigned to, with the time, place, therapists and clients for each day. Clockify details, billing choices and edit controls are hidden.',
        shot: { src: 'programs-therapist.png', caption: 'What a therapist sees: only their own assigned days.' },
      },
    ],
    situations: [
      { when: 'A client has no billing choice', shows: 'A Choose billing badge appears on the client, and Book in Clockify stays off until Prepaid or Regular session is picked.' },
      { when: 'A client already paid (Prepaid)', shows: 'No Clockify entry is created or touched, and nothing goes on their calendar. If they already have an overlapping session in Clockify, a warning notes it.' },
      { when: 'Extra clients only come for one day', shows: 'Add them to the program and untick the days they don’t attend. Only ticked days are counted or booked.' },
      { when: 'Two regular clients share one therapist (dyad)', shows: 'Each gets their own billable session on their own project with that therapist. The row notes the dyad (or warns if a client refuses dyads).' },
      { when: 'A therapist’s camp entry overlaps their client sessions', shows: 'Both are booked in Clockify and the row marks the overlap. Any pay calculation from Clockify hours must count that overlapping time once.' },
      { when: 'A session is already in Clockify', shows: 'Booking links the existing entry instead of creating a duplicate. If a linked entry isn’t billable, the row flags it.' },
      { when: 'A day falls on a clinic holiday', shows: 'The day shows a Clinic closed warning and its rows aren’t booked. Change the day, or the holiday in Settings.' },
      { when: 'A row couldn’t be booked', shows: 'The summary shows how many failed and marks each failed row in red with the reason so you can fix it and book again. If Clockify didn’t confirm, wait for the next sync first.' },
      { when: 'You need to change something already booked', shows: 'Booked rows, their day’s time and the shared Clockify details are locked. Delete the session on Appointments first, then sync or edit.' },
      { when: 'Someone else changed the program', shows: 'Saving or booking stops with Program changed elsewhere (or Couldn’t book) and a Reload button. Click Reload to load the latest version first.' },
    ],
  },
  {
    id: 'weekly-group',
    area: 'Scheduling',
    title: 'Run a group every week',
    summary:
      'For a group that keeps going, such as a school skills group every Monday. Set its day, time and lead therapist once and add the clients who come. The app makes each week’s date with the same therapist and clients, and books it.',
    who: 'Scheduling team, admins and owners (Plan schedules). Deleting sessions that are already booked needs an owner or admin.',
    needs: 'schedule.plan',
    prereqs: [
      { text: 'The group’s shared project and service must already exist in Clockify.' },
      { guide: 'make-sessions-ahead', text: 'Make sessions ahead must be switched on for new dates to be added by themselves. While it’s off, the group has an Add coming dates button.' },
      { guide: 'group-program-accounts', text: 'If the clients are booked under one shared account, put it on the Group program accounts list first.' },
    ],
    steps: [
      {
        text: 'Open Programs & events and click New program. Under When it runs pick Every week, then set the day, the times and the lead therapist. Leave Last date empty while the group keeps going. Click Create program.',
        shot: { src: 'weekly-group-new.png', caption: 'A new group every Monday, led by one therapist.' },
      },
      {
        text: 'Every week shows the pattern. The coming dates are already there, as many weeks ahead as your recurring sessions.',
        shot: { src: 'weekly-group-card.png', caption: 'The group’s day, time, lead and place.' },
      },
      {
        text: 'Click Add clients and choose Prepaid or Regular session for each. A regular session also needs a service, and the therapist or shared account it’s booked under each week. Untick a date somebody misses, then click Save.',
        shot: { src: 'weekly-group-clients.png', caption: 'Clients who come every week, with the dates each one is on.' },
      },
      {
        text: 'Check any warnings, then click Book in Clockify. You do this once: from then on new dates are booked by themselves. Coming dates shows each one and who leads it.',
        shot: { src: 'weekly-group-dates.png', caption: 'Booked dates, with a warning on the week the lead is away.' },
      },
      {
        text: 'To change the lead, day, time or room for good, or to end the group, click Change group. You see what happens to each coming date before saving, and choose what to do with the booked ones.',
        shot: { src: 'weekly-group-change.png', caption: 'Changing the lead: what it does to each date, and what to check.' },
      },
      {
        text: 'When a client leaves, click Take out… beside their name and pick the first day they’re not in the group.',
        shot: { src: 'weekly-group-leave.png', caption: 'The dates a client comes off, and their booked sessions.' },
      },
    ],
    situations: [
      { when: 'The clinic is closed on a group day', shows: 'No date is made that week. Every week says so, for example “No group on Mon, Dec 28 (closed: Holiday)”. If the holiday is removed, the date is added on the next run.' },
      { when: 'The group shouldn’t run one week', shows: 'Remove that date under Coming dates. It isn’t made again. If it’s booked, delete its sessions on Appointments first.' },
      { when: 'Someone else leads one week', shows: 'Not booked yet: change the therapist on that date. Booked: change that session’s therapist on Appointments, or use Decide if the lead is on time off. The group then shows who has it.' },
      { when: 'The lead has approved time off on a date', shows: 'The date is booked with the status “Therapist time off” (sick leave: “Therapist Cancellation”), not billed, so you can decide who covers it.' },
      { when: 'A client is away, on hold, discharged or hasn’t started yet', shows: 'New dates are made without them. On dates already made, a prepaid client who is away gets a warning: untick that date.' },
      { when: 'You changed one date by hand and later change the whole group', shows: 'That date keeps your change. The others follow the group.' },
      { when: 'You choose to leave the booked dates as they are', shows: 'They stay exactly the same. Dates that aren’t booked, and new ones, get the change.' },
      { when: 'A booked session can’t be deleted (for example it’s locked in Clockify)', shows: 'Its date stays as it was, and the message says how many sessions couldn’t be changed.' },
      { when: 'The lead no longer works here', shows: 'Every week says so and new dates have no therapist, until you pick a new lead with Change group.' },
      { when: 'The clients already have recurring sessions for this group', shows: 'A session with the same account, client and times is linked, not booked twice. Afterwards end those recurring sessions, but leave the sessions already made: they belong to the group now.' },
      { when: 'You want to see an earlier week', shows: 'Open Earlier dates at the bottom: who led and who came.' },
      { when: 'You’re a therapist', shows: 'You see only the dates you’re on, with the time, place and clients.' },
    ],
  },
  {
    id: 'accept-schedule',
    area: 'Scheduling',
    title: 'Accept a schedule',
    summary:
      'When the family says yes, accept the proposed schedule with a start date. The app checks every session again for that date, then makes the client’s recurring sessions in one step.',
    who: 'Scheduling team, admins and owners (Plan schedules)',
    needs: 'schedule.plan',
    prereqs: [
      { guide: 'propose-schedule', text: 'The schedule must be marked as proposed: you can only accept a proposal that has been offered to the family.' },
    ],
    steps: [
      {
        text: 'Open the client’s Proposal tab while the schedule is proposed, and click Accept.',
        shot: { src: 'proposal-accept-button.png', caption: 'A proposed version, ready to accept.' },
      },
      {
        text: 'Pick the start date: the first day the schedule applies. Every session is checked again for the 4 weeks from then (Proposal check weeks in Settings), because time off or bookings may have changed. A red line says what no longer fits. An orange one says which single day to sort out, with who could take the session that day and Give it to them.',
        shot: { src: 'proposal-accept.png', caption: 'Checked again from the start date: everything still fits.' },
      },
      {
        text: 'Click Accept and make recurring sessions. Each session becomes a recurring session from the start date, the holds end and the proposal is Accepted. Nothing goes to Clockify now: the weekly draft includes them from that week, and they’re published with it.',
        shot: { src: 'proposal-accepted.png', caption: 'Accepted: the sessions are now on the Recurring sessions tab.' },
      },
    ],
    situations: [
      { when: 'A session no longer fits on the start date', shows: 'It’s listed in red with the reason. Accepting asks first; fix the recurring session afterwards, or record changes instead.' },
      { when: 'A therapist has a one-off session or a day off after the start date', shows: 'It’s listed in orange with the day. Hand the session over there, pick a start date after that day, or accept anyway: the app asks first, because the therapist would be double-booked or away then.' },
      { when: 'The start date is in the past', shows: '“Pick a date from today on”, and Accept is greyed out.' },
      { when: 'A therapist is now on the client’s avoid list', shows: 'Accepting is refused with that reason. Make a new version with someone else.' },
      { when: 'The schedule is accepted', shows: 'The client leaves Needs a schedule and is listed as Accepted. The Proposal tab offers Start a new proposal.' },
    ],
  },
  {
    id: 'propose-schedule',
    area: 'Scheduling',
    title: 'Propose and revise a schedule',
    summary:
      'Offer the family the schedule you built, hold the therapists’ times while they decide, record what they said, and make a new version when they ask for changes. Every version stays, with its reply.',
    who: 'Scheduling team, admins and owners (Plan schedules)',
    needs: 'schedule.plan',
    prereqs: [
      { guide: 'recommend-schedule', text: 'Start a proposal and fill it with sessions: a therapist on every session, and a draft schedule to offer.' },
    ],
    steps: [
      {
        text: 'Open Schedule Proposals under Planning in the menu. It lists new clients who need a schedule and every proposal by status. Click a client to open their Proposal tab.',
        shot: { src: 'proposals-list.png', caption: 'Two clients with a weekly goal who still need a schedule.' },
      },
      {
        text: 'When every session has a therapist, click Mark as proposed as you offer the schedule to the family. This version is frozen and can’t be changed any more.',
        shot: { src: 'proposal-ready.png', caption: 'A draft ready to propose: both goals met, a therapist on every session.' },
      },
      {
        text: 'If a therapist’s time is already on hold for another client, it asks first and says for whom and until when. Click Go back to pick another time or therapist, or Propose anyway if you’re sure.',
        shot: { src: 'proposal-held.png', caption: 'The therapist’s time is already proposed to another client.' },
      },
      {
        text: 'Click Copy under Summary to send and paste it into your email to the family, or print it: it’s a table of the days and times, services, therapists’ first names, and the sessions and hours a month. A month is counted as 4 weeks. The app sends nothing itself. The therapists’ times are now on hold for this client until the date shown.',
        shot: { src: 'proposal-proposed.png', caption: 'Proposed: on hold for 14 days, with the summary ready to copy.' },
      },
      {
        text: 'While a schedule is proposed, anyone booking those therapists at those times for another client sees “On hold for a proposal”, in the Slot Finder, other proposals and the booking form. It’s a warning: they can still book.',
        shot: { src: 'proposal-hold.png', caption: 'Slot Finder for another client: the therapist on the proposal is On hold.' },
      },
      {
        text: 'When the family answers, click Record the reply. Pick Changes requested, tick the sessions they can’t do and write what they asked for; or pick Declined. Recording the reply ends the hold.',
        shot: { src: 'proposal-reply.png', caption: 'Changes requested: Wednesday doesn’t work for them.' },
      },
      {
        text: 'Click Make version 2. It copies version 1 so you only change what they asked for; their note is shown above and the sessions they can’t do stay red until you change them. Adjust, then mark it as proposed again. Earlier versions stay under Earlier versions, read-only, with the reply.',
        shot: { src: 'proposal-version2.png', caption: 'Version 2: their note above, and Wednesday still marked in red.' },
      },
    ],
    situations: [
      { when: 'A session has no therapist', shows: 'Mark as proposed is greyed out and says how many sessions still need one.' },
      { when: 'A hold has two days or less left', shows: '“Hold ends soon” on the Schedule Proposals page. Follow up with the family, or the times are freed for others when it ends.' },
      { when: 'The family declines', shows: 'The proposal ends and is listed as Declined. You can start a new one from the Proposal tab.' },
      { when: 'You started a proposal by mistake, or as a test', shows: 'Until a version is marked as proposed, the button is Delete. It asks first, then the proposal leaves the list. A client who still needs a schedule is listed as Needs a schedule again.' },
      { when: 'You withdraw a proposal you marked as proposed', shows: 'It ends, its holds are released, and it stays in the list as Withdrawn. It can’t be deleted, because the family may have it.' },
      { when: 'A withdrawn proposal was never marked as proposed', shows: 'Open the client’s Proposal tab and click Delete to clear it from the list.' },
      { when: 'You want a longer or shorter hold', shows: 'Owners and admins change Proposal hold days in Settings, Configuration, Scheduling rules (1–60, default 14).' },
      { when: 'You don’t have Plan schedules', shows: 'Schedule Proposals isn’t in the menu and the Goals and Services, Recurring sessions, Availability, Time off and Proposal tabs aren’t shown.' },
    ],
  },
  {
    id: 'recommend-schedule',
    area: 'Scheduling',
    title: 'Recommend a schedule for a new client',
    summary:
      'Start a proposal on a new client’s profile and let the app build a weekly schedule from their goals and the times they can come, checking every slot like the Slot Finder. Then change any session, with the checks re-run each time.',
    who: 'Scheduling team, admins and owners (Plan schedules)',
    needs: 'schedule.plan',
    prereqs: [
      { guide: 'client-availability', text: 'Set when the client can come: Recommend only places sessions inside those times.' },
      { text: 'Set the client’s weekly goals on the Goals and Services tab, with Add goal: they say how many hours to place.' },
    ],
    steps: [
      {
        text: 'Set the client’s weekly goals on the Goals and Services tab and when they can come on the Availability tab first (see Set when a client can come). Then open the Proposal tab and click Start a proposal.',
        shot: { src: 'proposal-start.png', caption: 'The Proposal tab before a proposal is started.' },
      },
      {
        text: 'Click Recommend schedule. Each goal is split into sessions by its session length and placed inside the times the client can come. Every slot is checked over the next 4 weeks (Proposal check weeks in Settings): therapists’ hours, time off, last day, location, sessions already booked and their weekly maximum. It keeps one therapist per service where it can, tries preferred therapists first, and uses the same time each day. Only when nobody is free every week, it takes a therapist with one single day in the way.',
        shot: { src: 'proposal-recommended.png', caption: 'Both goals met: ABA 6 of 6 h with one therapist at 5 PM, Speech on Tuesday at 3 PM.' },
      },
      {
        text: 'Check Goals: a tick means the schedule gives the full weekly amount. A goal it couldn’t meet says why, for example “No therapist who offers this service is free in the times they can come”.',
      },
      {
        text: 'Look at Days to sort out under the week. It lists each therapist who is free every week except a single day, what they have that day and who could take it. Click Who could take …’s session? and then Give it to them to hand it over. Or leave it for now: it stays listed, and is shown again when you accept.',
        shot: { src: 'proposal-sort-days.png', caption: 'Free every Monday except one, and who could take the session that day.' },
      },
      {
        text: 'Click a session to change it: the day, times, how often it repeats, service or therapist. The location is the one on the client’s service. If it says No location yet, click Pick it on Goals and Services, set it there and come back. The therapist list is the Slot Finder for that slot: Fits first, then Almost fits with what’s in the way. Click Save; the session is checked again.',
        shot: { src: 'proposal-session.png', caption: 'Changing a session. The location comes from the client’s service.' },
      },
      {
        text: 'To change only the day or time, hold the session and drag it to another place in the week, in steps of 15 minutes. A note beside it says what’s in the way there, or Nothing in the way. Let go to move it. If there’s a warning, it asks first: Move it anyway, or Put it back. Undo in the message that follows puts it back too, and Escape stops a drag. On a phone, open the session instead.',
        shot: { src: 'proposal-drag.png', caption: 'Dragging a session: what’s in the way at that time shows beside it.' },
      },
      {
        text: 'To see everyone, click the button beside the therapist (See who is available). Once somebody is picked who has a session then, a line under the list says so.',
        shot: { src: 'proposal-picker-button.png', caption: 'The button beside the therapist, and the line when they already have a client every week then.' },
      },
      {
        text: 'Read it from the top. Free every week has nothing in the way. Free every week, once these are sorted out has no other weekly session, only single days, such as a one-off session or a day off. Has another session every week has a client then each week.',
        shot: { src: 'proposal-picker-list.png', caption: 'One therapist only has a one-off session on Jan 11. The other has a client every week.' },
      },
      {
        text: 'Click What to do about …’s session? to see who could take the session in the way. A one-off can be handed over there with Give it to them. For a weekly one, change its therapist on that client’s profile, under Recurring sessions. Then click Choose on the therapist you want and save the session.',
        shot: { src: 'proposal-picker-sort.png', caption: 'Nobody else is free for this one-off: move it, or start the new weekly session after it.' },
      },
      {
        text: 'A session with something in the way gets a red outline and a warning sign; the count above the week says how many need a look. Open it to see what, and fix it or pick someone else. Use Add session for an extra one, and Remove in the session to take one out.',
        shot: { src: 'proposal-issue.png', caption: 'Moved to Friday: the therapist asked for that day off.' },
      },
    ],
    situations: [
      { when: 'The client’s times aren’t set', shows: '“Add when the client can come on the Availability tab first”, and Recommend schedule is greyed out. You can still add sessions by hand.' },
      { when: 'Recommend can’t place every session', shows: 'The goal shows how much it placed (“4 of 6 h”) and why. Add the missing sessions by hand, or widen the client’s times.' },
      { when: 'You click Recommend again', shows: 'It asks before replacing the sessions shown with a new recommendation.' },
      { when: 'A therapist’s last day or time off falls in the weeks checked (4 unless changed)', shows: 'They aren’t recommended for that slot, and show under Almost fits with the date.' },
      { when: 'A therapist is free every week except for a one-off session', shows: 'They’re under “Free every week, once these are sorted out”, and the session says who could take it, or that nobody is free to. One-off sessions are found up to 26 weeks ahead, further than the weeks checked for hours and time off.' },
      { when: 'A therapist’s weekly client is already booked for the coming weeks', shows: 'It counts as one session “every week”, not as several one-offs.' },
      { when: 'Nobody is free every week, and a therapist has one single day in the way', shows: 'Recommend picks them, and lists the day under Days to sort out. With two or more days in the way they aren’t picked: choose them yourself with the button beside the therapist.' },
      { when: 'Nobody can take the one-off session', shows: '“Nobody is free to take it: move it, or start later.” Once it’s moved or given away, the day goes from the list.' },
      { when: 'You give away a one-off session before the family says yes', shows: 'It’s handed over right away, for that day only. The question reminds you the new schedule isn’t agreed yet: you can also do it once they accept.' },
      { when: 'Two sessions overlap', shows: '“Overlaps another session in this schedule” on both, side by side on the grid.' },
      { when: 'You don’t have Plan schedules', shows: 'The Goals and Services, Recurring sessions, Availability, Time off and Proposal tabs aren’t shown.' },
    ],
  },
  {
    id: 'client-availability',
    area: 'Scheduling',
    title: 'Set when a client can come',
    summary:
      'Record the weekly times a family says the client can come, where (clinic, in-home…), and the therapists they prefer. Booking, recurring sessions, drafts and the Slot Finder then warn on a session outside those times.',
    who: 'Scheduling team, admins and owners (Plan schedules)',
    needs: 'schedule.plan',
    steps: [
      {
        text: 'Open the client’s profile and go to the Goals and Services tab. Each weekly goal shows its session shape, for example “6 h a week · 2 h sessions (3 a week)”, or “any length” when no length is set. Then open the Availability tab and click Add times.',
      },
      {
        text: 'Pick Where: Any, Clinic, In-home, Online, Community or School, with a location for the clinic, and click Add and set times. Type the from and to times (or turn on Until end of day), pick every day with the same times under Same hours on, and click Apply.',
        shot: { src: 'client-availability-add.png', caption: 'The same time on two days.' },
      },
      {
        text: 'Each place has a card with the week as bars, like a therapist’s hours. Click a day to change it, or Add place for somewhere else. Nothing is saved until you click Save availability.',
        shot: { src: 'client-availability-list.png', caption: 'The weekly times at the clinic.' },
      },
      {
        text: 'If the times only hold for a while, like a school term, click Edit dates. For different times later, give the current schedule an end date, then click New schedule, change the times and save.',
        shot: { src: 'client-availability-dates.png', caption: 'A new schedule that starts with the times of the current one.' },
      },
      {
        text: 'If sessions ahead no longer fit the new times, a pop-up lists them before anything is saved. Click Save anyway to keep them with a warning, or Go back.',
        shot: { src: 'client-availability-outside.png', caption: 'The sessions the new times would leave out.' },
      },
      {
        text: 'On the Goals and Services tab, under Services and goals, click the pencil on a service and pick a therapist. You can write a short note for the team under their name. Only therapists who offer that service are listed. Someone on the client’s avoid list can’t be added. Click Save.',
        shot: { src: 'client-availability-preferred.png', caption: 'A service’s therapists, with a note for each.' },
      },
      {
        text: 'From now on, a time outside these windows is flagged everywhere a session is planned: the booking form, the session form, recurring sessions, draft weeks, and the Slot Finder’s About the client note. Preferred therapists for the service come first in the Slot Finder.',
        shot: { src: 'client-availability-slot-finder.png', caption: 'A Tuesday slot: the Slot Finder says it’s outside when they can come.' },
      },
      {
        text: 'When the family will be away, open the Time off tab and click Add. Those days show Away on the client’s Schedule tab and in the Calendar’s Client view.',
        shot: { src: 'client-away-schedule.png', caption: 'Three days of time off.' },
      },
      {
        text: 'If sessions are booked then, a pop-up lists them before anything is saved. The ones with enough notice are ticked: confirm, and they’re cancelled for the client. Late ones aren’t ticked, because your cancellation policy may charge for them.',
        shot: { src: 'client-away-popup.png', caption: 'The sessions booked while they’re away.' },
      },
      {
        text: 'Recurring sessions that aren’t made yet still go on the schedule, shown as cancelled and not billed. So you see what was missed, and the therapist is free for someone else.',
        shot: { src: 'client-away-draft.png', caption: 'Next week’s draft: the sessions while they’re away are struck through.' },
      },
    ],
    situations: [
      { when: 'Two times overlap on a day at the same place', shows: '“These hours overlap.” The same time at another place is fine.' },
      { when: 'The dates overlap another schedule', shows: '“Overlaps another schedule”, with its dates. Change one of them first.' },
      { when: 'Two schedules share days because times were added one by one', shows: 'A line says so. On those days, the times of both count.' },
      { when: 'No times are set yet', shows: '“No availability set”. Nothing is checked against availability until at least one time is added.' },
      { when: 'A session is on a day or time not listed', shows: '“Outside when the client can come”. It’s a warning only: you can still save, for example for a one-off make-up.' },
      { when: 'A schedule’s dates have passed', shows: 'It’s marked Ended and no longer counts. If no time is in effect that day, nothing is flagged.' },
      { when: 'The family tells you too late to cancel for free', shows: 'A recurring session goes on as a normal one with a warning. You decide if it’s a late cancellation.' },
      { when: 'They come back sooner, or the trip is off', shows: 'Change or remove the time off. The pop-up lists the sessions cancelled for it, and puts the ticked ones back.' },
      { when: 'Both the client and the therapist are away', shows: 'It counts as cancelled by the client: nobody has to cover it.' },
      { when: 'You’d rather leave these sessions out', shows: 'An admin can switch off Keep sessions while a client is away in Settings, Scheduling rules.' },
      { when: 'The therapist you want isn’t in the Therapists picker for a service', shows: 'They’re already listed, on the avoid list, not taking sessions, or don’t offer that service.' },
      { when: 'You don’t have Plan schedules', shows: 'The Goals and Services, Recurring sessions, Availability, Time off and Proposal tabs aren’t shown.' },
    ],
  },
  {
    id: 'travel-time',
    area: 'Scheduling',
    title: 'Travel time between locations',
    summary:
      'When a therapist works at more than one location (for example Mississauga and Brampton), the clinic sets how many minutes they need to travel between them. A session at another location, closer than that to their nearest session, is flagged everywhere sessions are planned. Going between the clinic and a client’s home has its own time.',
    who: 'Admins and owners (the setting); the scheduling team (the warnings)',
    needs: ['schedule.plan', 'settings.access'],
    prereqs: [{ text: 'Add the therapist’s hours for each location on their staff profile, in the Availability tab: one card per location.' }],
    steps: [
      { text: 'Open Settings, Scheduling rules. Under Travel time between locations, set the minutes (45 by default). Set 0 to turn the warning off.' },
      { text: 'Beside it, under Travel time between clinic and in-home, set the minutes needed between a clinic session and an in-home one (20 by default). It counts even when both sessions have the same location. Set 0 to turn it off.' },
      { text: 'On the staff profile, Availability tab, add hours for both locations. A note appears: it says how much travel time is needed and lists days where hours at two locations are closer than that.' },
      { text: 'If a therapist would rather stay at one location on any given day, open their Availability tab and switch on One location per day. A session at another location than their other sessions that day is then flagged, however far apart they are.' },
      { text: 'Book or change a session as usual. If the therapist has another session at a different location too close before or after it, the booking form row and the session form show an amber warning such as “Only 20 min after a session at Mississauga: 45 min needed to travel”. You can still save.' },
      { text: 'In Draft weeks and Weekly recurring sessions, the same warning is listed under the session’s checks. In the Slot Finder, such a therapist is under Almost fits with the reason.' },
    ],
    situations: [
      { when: 'Two sessions at the same location, or one has no location', shows: 'No travel warning, unless one is at the clinic and the other in-home.' },
      { when: 'A clinic session and an in-home one closer than their travel time', shows: '“Right before an in-home session: 20 min needed to travel”, or the same after a clinic session. With exactly that many minutes between them, nothing is flagged.' },
      { when: 'A clinic session and an in-home one at different locations', shows: 'The longer of the two travel times is needed.' },
      { when: 'Two in-home sessions in a row', shows: 'No travel warning when their location is the same: the app doesn’t know how far apart the homes are.' },
      { when: 'Sessions back to back at different locations', shows: 'The warning says “Right after a session at …”.' },
      { when: 'Travel time set to 0', shows: 'No travel-time warnings between locations. A therapist set to One location per day is still flagged for a second location that day.' },
      { when: 'One location per day is on and the hours name two locations on a weekday', shows: 'A note on the Availability tab names those days.' },
      { when: 'Hours at two locations less than the travel time apart', shows: 'A note on the Availability tab lists the days; hours still save.' },
    ],
  },
  {
    id: 'slot-finder',
    area: 'Scheduling',
    title: 'Find who can take a slot',
    summary:
      'The Slot Finder checks every active therapist against a day, time and service (and, if you pick one, a client), then lists who fits, who almost fits and why, and who can’t. Book or add to a draft from the result.',
    who: 'Scheduling team, admins and owners (Plan schedules)',
    needs: 'schedule.plan',
    prereqs: [
      { text: 'Therapists’ weekly hours and the services they offer are set on their staff profiles: the Slot Finder only suggests people who work then and offer the service.' },
    ],
    steps: [
      {
        text: 'Open Slot Finder under Planning in the menu. Or, in the Calendar’s Client view, click Find a therapist under a client whose weekly goal isn’t met: the client and the week are filled in for you.',
        shot: { src: 'slot-finder-from-client-view.png', caption: 'Find a therapist under a client short of their goal (6 of 9 h).' },
      },
      {
        text: 'Fill in the slot: the day, Repeat (just this day, or every week for 4 to 26 weeks), start and end, and the service. Pick a location to check where their hours are, or leave Any. Add the client to check their therapists to avoid and their own time off. Click Find who can take it.',
        shot: { src: 'slot-finder-form.png', caption: 'Every Tuesday for 4 weeks, 4:30–6:30 PM, in-home ABA, for one client.' },
      },
      {
        text: 'Read the result. Fits lists who is free with nothing in the way, best first: the client’s preferred therapists, those who already see this client, those who want more hours, then the least booked. Almost fits shows the one thing in the way, in words. Each row shows their hours booked that week and their weekly goal. “Could be a dyad with …” means they’re booked with one client then, and both clients allow a dyad: it’s your call.',
        shot: { src: 'slot-finder-results.png', caption: 'One therapist fits all 4 weeks; one almost fits (works until 5 PM).' },
      },
      {
        text: 'Click Show on Can’t to see who’s ruled out and why: doesn’t offer the service, not bookable, can’t be booked with this client, or several things in the way.',
        shot: { src: 'slot-finder-cant.png', caption: 'Can’t, with every reason for each therapist.' },
      },
      {
        text: 'Click Book on the therapist you want. The booking form opens with the therapist, client, service, day, time and (for a weekly slot) the weekly series filled in. Check it and click Book. Nothing is booked until you do.',
        shot: { src: 'slot-finder-book.png', caption: 'The booking form, filled in from the Slot Finder.' },
      },
      { text: 'Already in a session’s form? The button beside the therapist list does the same check there: see Pick the best therapist for a session.' },
      { text: 'Planning a draft week instead? With a client picked, Add to draft puts the session in that week’s draft (when the week has one). You can change it in the Staff or Client view before publishing.' },
    ],
    situations: [
      { when: 'No one fits', shows: '“No one is free with nothing in the way. Look at Almost fits.” Almost fits says what would have to change for each person.' },
      { when: 'A therapist is booked then with one client, and that client and yours are both set to Yes for dyads', shows: '“Could be a dyad with …” and that client’s time, under Almost fits. Without a client picked, or if either isn’t Yes: “Already booked then”.' },
      { when: 'A weekly slot fits only some weeks', shows: '“Fits 3 of 4 weeks” and the reason with its dates, for example “Away: Tue, Dec 22”.' },
      { when: 'The client is away, outside when they can come, already booked then, doesn’t take the service, or the time doesn’t suit their siblings or therapy days', shows: 'An About the client note above the results. It applies whoever takes the slot.' },
      { when: 'Every room for the service at that location is full then', shows: '“No room free then” above the results. Pick another time or location.' },
      { when: 'A therapist’s client is away or cancelled then', shows: 'The therapist counts as free, and the cancelled session doesn’t count in their hours. Recommend and Sick-day cover say the same.' },
      { when: 'A therapist isn’t taking new clients', shows: '“Not taking new clients” when you’ve picked a client they’ve never seen. Their own clients are fine.' },
      { when: 'A therapist has no weekly hours set', shows: '“No hours set” under Almost fits: the app can’t tell if they’re free. Set their hours on their profile.' },
      { when: 'The week has no draft', shows: 'No Add to draft button. Start the draft from the Staff or Client view first, or use Book.' },
      { when: 'You don’t have Plan schedules', shows: 'Slot Finder isn’t in the menu, and the page says you don’t have access.' },
    ],
  },
  {
    id: 'therapist-picker',
    area: 'Scheduling',
    title: 'Pick the best therapist for a session',
    summary:
      'The button beside the therapist list in a session’s form shows every therapist in the order to ask them: who is free, who could have both clients, and what is in the way for everyone else. For someone who is busy, it also shows who could cover the session they have.',
    who: 'Anyone who can book or change sessions, or plan schedules, and can see staff profiles',
    needs: 'appointments.edit',
    prereqs: [
      { text: 'Therapists’ weekly hours and the services they offer are set on their staff profiles: without them the app can’t tell who is free.' },
    ],
    steps: [
      {
        text: 'Open a session’s form: a new session, Edit, a draft session, a recurring session, a session of a new client’s proposal, or Decide for a therapist’s time off. Fill in the day and time, and the client and service if you know them. If you know who you want, pick them from the list as usual.',
      },
      {
        text: 'Otherwise click the button beside the list (See who is available). If the person already picked has a session then, a line under the list says so.',
        shot: { src: 'therapist-picker-button.png', caption: 'The button beside the therapist, and the line when they’re already busy.' },
      },
      {
        text: 'Read the list from the top. Available is who is free, best match first: the client’s preferred therapists, those who already see them, those who want more hours, then the least booked. After them come the people with one thing in the way, then those who aren’t a good match, each with the reason.',
        shot: { src: 'therapist-picker-list.png', caption: 'One is free. The next has another client then, and the two could be a dyad.' },
      },
      {
        text: 'Want someone who is busy? Click Who could cover …’s session? under their name. It lists who could take that session, and says Swap with … when the two therapists can simply trade.',
        shot: { src: 'therapist-picker-cover.png', caption: 'This family keeps their therapists, and one of them can swap.' },
      },
      {
        text: 'Give it to them hands that other session over right away, after asking you. A booked one is saved with the type Coverage. It changes that day only, not the weeks after.',
      },
      {
        text: 'Click Choose on the therapist you want, then save the session in its form. Choose alone saves nothing. Until you save, your session stays with the therapist it had.',
      },
    ],
    situations: [
      { when: 'Nobody is free', shows: '“Nobody is free with nothing in the way.” The people below it are the closest, with what would have to change.' },
      { when: 'A therapist has another client then, and both clients are set to Yes for dyads in that service', shows: '“Could be a dyad with …” and they come before the others who are busy. If the parents or a clinician said no, it says so.' },
      { when: 'The session repeats', shows: 'A new weekly series is checked on its days: “Free 3 of 4 days”. Editing one booked session checks that day only. For a change that lasts, look in the Slot Finder.' },
      { when: 'It’s a recurring session, or in a new client’s proposal', shows: 'The list is about every week: who is free for good, who only has single days to sort out, and who has another client every week. See Recommend a schedule for a new client.' },
      { when: 'The client or service isn’t picked yet', shows: 'A line saying they aren’t counted. Times, time off and other sessions still are.' },
      { when: 'Someone says Can’t be picked', shows: 'The reason is beside their name, such as the client’s avoid list or being away, or that form’s own list doesn’t offer them.' },
      { when: 'The session in the way repeats every week', shows: 'Who could cover it, but no Give it to them. Change its therapist on the client’s profile, under Recurring sessions.' },
      { when: 'A session was cancelled, or a week’s recurring session was deleted', shows: 'The therapist is free then, whatever the notice. A deleted one frees that week only: the weeks after are still kept for the client. If the family cancelled, change the status instead of deleting, so there is a record.' },
      { when: 'A client has stopped service, or that service has ended', shows: 'Their recurring session stays on the profile as a record, but its therapist is free after the last day. With no last day entered, they’re free as soon as the status is Stopped service.' },
      { when: 'The family wants to hear first, or keeps their therapist', shows: 'Both are said above the list, and only the therapists they keep are suggested.' },
      { when: 'You plan schedules', shows: 'Draft sessions count too, as sessions and in the hours. Without Plan schedules only booked and recurring sessions do.' },
      { when: 'You give a session to someone who isn’t free', shows: 'The question lists what to check first. You can still go ahead, and the calendar flags the session afterwards.' },
    ],
  },
  {
    id: 'sick-day-cover',
    area: 'Scheduling',
    title: 'Cover a sick day',
    summary:
      'When a therapist calls in sick, Sick-day cover lists each of their sessions that day with who could take it, and who else is off. For sessions marked “Therapist time off”, or “Therapist Cancellation” (sick leave, or one they cancelled), you can decide right there; for the others you make the change yourself.',
    who: 'Scheduling team, admins and owners (Plan schedules)',
    needs: 'schedule.plan',
    prereqs: [
      { text: 'Therapists’ weekly hours and the services they offer are set on their staff profiles: only people who work then and offer the service are suggested.' },
    ],
    steps: [
      {
        text: 'Open Sick-day cover under Planning in the menu and pick the therapist. The day starts as today; change it to plan ahead. The top line says how many sessions need cover, and Also off lists who else is away.',
        shot: { src: 'cover-pick.png', caption: 'Who’s out, and who else is off that day.' },
      },
      {
        text: 'Read each session. Can take it lists who is free with nothing in the way, best first: the client’s preferred therapists, those who already see the client, those who want more hours, then the least booked.',
        shot: { src: 'cover-can-take.png', caption: 'One person can take the 9 AM session: the family asks for her.' },
      },
      {
        text: 'When nobody is free, Dyad options suggests ways two clients could share one therapist, if both are set to Yes. Almost fits is open then, with the one thing in each person’s way. Open Not a good match to see everyone else and why. Or take the session yourself.',
        shot: { src: 'cover-nobody.png', caption: 'Nobody is free in the afternoon: one dyad would cover it, and three almost fit.' },
      },
      {
        text: 'Make the change where you usually do: ask the person, then book the session for them in Appointments or the Calendar, and have the sick therapist’s one removed (needs Delete sessions). A Draft session is changed in the Staff or Client view before publishing.',
        shot: { src: 'cover-draft.png', caption: 'A day in next week’s draft, with the therapist’s time off.' },
      },
      {
        text: 'Book the session with Session type Coverage. When you look again, it’s under Already covered, with who has it.',
        shot: { src: 'cover-covered.png', caption: 'The day’s only session is already covered.' },
      },
      { text: 'Better still, record the sick call as time off first (Record it, under the top line). Its sessions are then marked, each gets a Decide button here, and that person isn’t suggested for anyone else’s sessions that day.' },
      {
        text: 'A family may be happy to have the session somewhere else that day. Or somewhere else that day lists the same therapy at the clinic instead of at home, or the other way round, with who is free then and whether the price changes. Ask the family, then click Decide, choose Another therapist covers it and pick it under Service that day.',
        shot: { src: 'cover-other-way.png', caption: 'One person can go to their home, and two are free at the clinic.' },
      },
    ],
    situations: [
      { when: 'The session is held somewhere else that day', shows: 'Only that date changes. The hours count towards the weekly goal, and the session gets that service’s price. The recurring session and the client’s services stay as they are.' },
      { when: 'A line says “They don’t take it yet”', shows: 'That service isn’t on the client’s profile. You can still book it for that day. If their Clockify project doesn’t have it, the app says so: add it there first.' },
      { when: 'Someone has covered this client before', shows: '“Covered them 3 times, last Dec 8” beside their name: the family already knows them.' },
      { when: 'A brother or sister also comes that day', shows: '“… also comes that day” under the session, so you can think about the family’s pick-up before moving either.' },
      { when: 'The client has a flag', shows: '“Tell the family before changing this”, and for Only them only the kept therapists under Can take it. Others who are free are under Almost fits, with “Client keeps their therapist”: ask the family first. If they’d rather not, cancel the session.' },
      { when: 'Nobody is free', shows: '“Nobody is free.” Almost fits, when there is anyone, says what stands in each person’s way.' },
      { when: 'Nobody is free and a dyad would work', shows: 'Dyad options: either a therapist takes this client together with theirs, or a therapist takes another’s client together with theirs, which frees that person for this session.' },
      { when: 'The client isn’t set to Yes for dyads', shows: 'A line saying so. Nobody is asked to take them together with another client, though someone can still be freed by pairing two other clients.' },
      { when: 'The client is away then', shows: 'A Client away badge. It isn’t counted as needing cover.' },
      { when: 'The session’s room has no space for another therapist', shows: 'A Room full badge. Pick another room when you book the cover.' },
      { when: 'The therapist is only off for part of the day', shows: 'Sessions outside those hours are marked Outside their time off and aren’t counted.' },
      { when: 'A session was already cancelled', shows: 'It isn’t listed; the top says how many were left out. Its therapist counts as free.' },
      { when: 'Recurring sessions that day aren’t booked or drafted', shows: 'A line saying how many, with a link to Weekly recurring sessions. Book or draft the day to see them here.' },
      { when: 'The session’s service isn’t one of yours', shows: 'A message on that session: set its service in Appointments, then look again.' },
      { when: 'You don’t have Plan schedules', shows: 'Sick-day cover isn’t in the menu, and the page says you don’t have access.' },
    ],
  },
  {
    id: 'therapist-time-off',
    area: 'Scheduling',
    title: 'Sort out sessions while a therapist is away',
    summary:
      'When a therapist is off, their sessions stay on the calendar marked “Therapist time off” (“Therapist Cancellation” for sick leave). For each one you record what the family wants: another therapist covers it, it moves to another day, or no cover. You can also record that the clinic cancelled it. The tile then shows who has it, and changes by itself if the cover changes.',
    who: 'Scheduling team, admins and owners (anyone who can edit and book appointments)',
    needs: 'appointments.edit',
    prereqs: [
      { text: 'Clockify’s Session Status field has the option “Therapist time off”. Without it, sessions can’t be marked.' },
      { guide: 'time-off-requests', text: 'The time off is entered and ready to approve.' },
    ],
    steps: [
      {
        text: 'Approve the time off. If sessions are booked then, a pop-up lists them. Leave them ticked and click Approve and mark: they stay on the calendar, aren’t billed, and wait for you. Sick leave marks them “Therapist Cancellation”; other leave marks them “Therapist time off”. Untick one that is going ahead anyway.',
        shot: { src: 'off-mark.png', caption: 'Approving time off with two sessions booked that day.' },
      },
      {
        text: 'Sessions the app makes later for those days (Make sessions ahead, or publishing a week) are marked by themselves, and a draft week shows it before you publish. There you can already give the session to someone else. You can switch the marking off: Settings → Scheduling rules → Mark sessions during time off.',
        shot: { src: 'off-draft.png', caption: 'A draft week: the therapist is off from Wednesday.' },
      },
      {
        text: 'Look at the therapist’s day on the calendar. An amber dashed tile still needs a decision; the others say what was decided.',
        shot: { src: 'off-tiles.png', caption: 'One day off: two sessions covered, one moved, one declined, and one still to decide.' },
      },
      {
        text: 'Ask the family. Then click the tile and Decide. For cover, pick who takes it (people who are free then come first) and change the day or start if it suits them better. Click Book cover.',
        shot: { src: 'off-decide.png', caption: 'Booking Leo to cover the session at the same time.' },
      },
      {
        text: 'A therapist cancels a session without being away? Set its status to Therapist Cancellation. It then has the same Decide button and choices. If they’re away, add their time off too, so nobody books them.',
        shot: { src: 'off-therapist-cancelled.png', caption: 'The therapist cancelled this session: Decide opens the same choices as time off.' },
      },
      {
        text: 'If whoever covers cancels, set their session’s status to Therapist Cancellation. A note reminds you to add their time off if they’re away. Then click Find cover again and pick somebody else.',
        shot: { src: 'off-cover-again.png', caption: 'Tess cancelled the cover: find someone again from her session.' },
      },
      {
        text: 'If the family would rather wait, choose Move it to another day and pick the new time with their own therapist. If they don’t want cover at all, choose The family doesn’t want cover: nothing is booked and there’s no fee.',
      },
      {
        text: 'If the clinic had to cancel, choose The clinic cancelled it and click Save: nothing is booked and there’s no fee. To say why, add a note to the session.',
        shot: { src: 'off-clinic-cancelled.png', caption: 'Recording that the clinic cancelled the session.' },
      },
      {
        text: 'To do a whole day at once, open Find cover on the time off. Sessions still to decide have a Decide button, and Decided lists the rest.',
        shot: { src: 'off-cover-page.png', caption: 'Sick-day cover: four sessions decided, and one to go.' },
      },
    ],
    situations: [
      { when: 'The status is Therapist Cancellation', shows: '“Needs a decision”, the same as time off, also on Sick-day cover. Sessions cancelled more than a week ago with nothing decided stay plain cancelled ones.' },
      { when: 'The cover is moved, or given to someone else', shows: 'The away therapist’s tile shows the new time or name by itself.' },
      { when: 'The covering therapist cancels (status Therapist Cancellation), or their session is deleted', shows: '“Cover fell through, needs a decision”: the original tile turns amber again. The cancelled session has a Find cover again button too, and later says who has it now.' },
      { when: 'You look for cover again after someone cancelled', shows: 'They’re still listed, after the others and marked as having cancelled this session: a cancellation alone leaves their time open. Enter their time off, for example when they’re sick, and they aren’t offered.' },
      { when: 'The one who cancelled can come after all', shows: 'Pick them again: their own session goes ahead, and nothing is booked twice.' },
      { when: 'The family cancels after agreeing to cover', shows: '“Family cancelled the cover”. Your usual cancellation rules apply to the covering session.' },
      { when: 'Someone booked the cover as a normal Coverage session at the same time', shows: 'It’s found by itself: the tile says who covers.' },
      { when: 'The time off is removed, shortened or moved back to waiting', shows: 'A pop-up offers to put the marked sessions back to normal, billing included. Ones somebody else already has start unticked; if you put one back, cancel the other.' },
      { when: 'You try to change the therapist on a marked session', shows: 'There’s no Therapist field: use Decide, so the away therapist’s session stays where it was.' },
      { when: 'You start a draft from last week', shows: 'The session is back with its own therapist, and the cover isn’t repeated.' },
      { when: 'A week was duplicated in Clockify', shows: 'The status is copied too. Those sessions get the warning “Marked as therapist time off, but they aren’t away then”: set their status back.' },
    ],
  },
  {
    id: 'service-hold',
    area: 'Clients',
    title: 'Pause or end one service',
    summary:
      'A family sometimes pauses only one service (“ABA is on hold until January, no speech or OT”). Pause or end each service on its own, so the others carry on. Nothing can be booked for a paused service until you resume it, and a reminder is raised before its return date (a week, unless changed in Settings) so you can confirm with the family. Resuming offers the sessions the pause took off the schedule again.',
    who: 'Scheduling team, admins and owners (edit clients)',
    needs: 'clients.edit',
    steps: [
      {
        text: 'Open the client’s profile, go to the Goals and Services tab and find the service. Open the … menu on its row and click Pause. Pick the first day on hold: today, or a day ahead if they still come until then. Pick the day they expect to restart (you can leave it empty if nobody knows yet). Sessions before the first day stay. If sessions are booked or drafted during the pause, the pop-up lists them and asks what should happen: cancel them for the client, delete them, or keep them. Then click Pause.',
        shot: { src: 'service-hold-pause.png', caption: 'Pausing ABA from Dec 29, with no return date yet: the sessions planned from then on are counted, the late one apart.' },
      },
      {
        text: 'For a service that is finished, click End in the same menu and pick its last day. It stays listed as “Ended on …” so you know what they used to take. Sessions after that day aren’t made. Bring back undoes it. If sessions are still planned after that day (booked, in a draft, or standing), the pop-up lists them and asks what should happen: cancel them for the client, delete them, or keep them.',
        shot: { src: 'service-hold-end.png', caption: 'Ending Speech Therapy: a booked session inside 24 hours is a late cancellation, only cancelled if you tick the box.' },
      },
      {
        text: 'A week before the return date (Paused service reminder in Settings) a notification appears in the bell: “… is due back …”. Confirm with the family that they’re ready, then click Resume service on the notification (or Resume on the client’s service) and pick their first day back. If the date changed, click Change dates on the client’s service: the reminder is replaced for the new date.',
        shot: { src: 'service-hold-reminder.png', caption: 'The reminder a week before the return date, with Resume service.' },
      },
      {
        text: 'The app never resumes a service by itself. Until you press Resume, nothing can be booked or published for it from the first day on hold, even after the return date; the service reads “confirm and resume” in amber.',
        shot: { src: 'service-hold-paused.png', caption: 'ABA is on hold, with an earlier pause in its history. Speech Therapy has ended.' },
      },
      {
        text: 'When you press Resume and pick the first day back, the pop-up lists the sessions that are missing because of the pause, up to the last week that has a schedule. Ones with something to check, such as the therapist being busy now, start unticked. Tick the ones to have again and save: the button says how many come back. Cancelled sessions get their usual status back; the others are booked again, or added to the draft of a week that isn’t published yet.',
        shot: { src: 'service-hold-resume.png', caption: 'Resuming ABA: the missing sessions, ready to bring back.' },
      },
      {
        text: 'Owners and admins can change the notice hours and the two cancellation statuses under Settings, Cancellations, Client cancellations.',
        shot: { src: 'service-hold-settings.png', caption: 'The Client cancellations card in Settings.' },
      },
    ],
    situations: [
      { when: 'All their services are paused', shows: 'Set the client’s Status to On hold as well. Drafts made before then get the warning “The client is on hold” and aren’t published. Their recurring sessions stay on the profile.' },
      { when: 'One service is paused and the client has others', shows: 'Only that service reads “On hold until …”. Their other services and sessions are untouched.' },
      { when: 'You pause with no return date', shows: 'It reads “On hold from …”. No reminder is raised until you give a date.' },
      { when: 'The pause starts on a day ahead', shows: 'Sessions before that day stay and new ones are still made. Sessions already booked from that day on get the warning “Service on hold”, and no new ones can be booked then. Remove pause takes it off if it isn’t happening after all, and offers the sessions it cancelled again.' },
      { when: 'A family pauses and comes back several times', shows: 'Each pause is kept with the day it started and the first day back, under “earlier pauses” below the service. Once a pause has a first day back, Pause again adds the next one.' },
      { when: 'The new pause overlaps another one', shows: 'It isn’t saved. Set the first day back on the earlier pause first, or change the dates.' },
      { when: 'The return date is already within a week when you save', shows: 'The reminder is raised straight away.' },
      { when: 'You pause or end a service that still has recurring sessions', shows: 'New drafts and Make sessions ahead leave those sessions out. Sessions already made stay as they are: remove them from the calendar if they shouldn’t happen.' },
      { when: 'You pause or end a service and sessions are still planned in that time', shows: 'A warning in the pop-up with how many booked sessions, draft sessions and recurring sessions (recurring ones only when ending), and what should happen to them. Cancel for the client saves the cancellation status; delete removes them; keep leaves them for you.' },
      { when: 'Someone books a session on a paused day, or moves one there', shows: 'It’s refused: “This service is paused then. Resume it on the client’s profile first.” Days before the first day on hold can still be booked. In a weekly series only the paused dates are left out.' },
      { when: 'A session you kept is on a paused day', shows: 'The warning “Service on hold until …”. You can still change its time that day or its status, or delete it. A draft session isn’t published until you resume.' },
      { when: 'Someone books a session after the service ended', shows: '“Service ended on …”, as something to check. It’s a warning only, so a make-up can still be booked.' },
      { when: 'A session in the Resume pop-up says “maybe for another reason”', shows: 'It was cancelled or removed during the pause, but not from the Pause pop-up. It starts unticked: tick it only if the family wants it back.' },
      { when: 'Nothing is listed when you resume', shows: 'No recurring session is missing, or no week from that day on has a schedule yet. Later weeks get their sessions when they’re made.' },
      { when: 'A booked session starts within the notice hours (24 by default)', shows: 'It’s a late cancellation. The pop-up says how many, and (with the cancellation policy on) how many would be billed a fee or covered as free. They’re only cancelled if you tick “Cancel the late ones too”; otherwise they stay booked.' },
      { when: 'The notice hours or the cancellation statuses need changing', shows: 'Owners and admins change them under Settings, Cancellations, Client cancellations.' },
      { when: 'You can’t edit or delete booked sessions, or don’t have schedule access', shows: 'The warning says what you can’t clear. Ask someone who can, or do it from the calendar.' },
      { when: 'You end a service that was paused', shows: 'The pause stops today and stays in the history, one that hasn’t started is taken off, the reminder closes, and it reads “Ended on …”.' },
      { when: 'You don’t have Edit clients', shows: 'You can see what is paused or ended, but not change it.' },
    ],
  },
  {
    id: 'gender-rule',
    area: 'Scheduling',
    title: 'Keep male therapists off female clients’ schedules',
    summary:
      'The clinic doesn’t book a male therapist with a female client. With the rule on, the app greys those therapists out when booking, leaves them out of the Slot Finder and proposals, and flags any session that already breaks it. It only works for people whose gender is set on their profile.',
    who: 'Scheduling team; admins and owners set the rule',
    needs: ['schedule.plan', 'settings.access'],
    steps: [
      {
        text: 'Open Settings, Scheduling rules and find No male therapists for female clients. It’s on from the start. Under its name you see how many sessions ahead break the rule, and how many people have no gender set. Click Show them to open that list.',
        shot: { src: 'gender-rule-setting.png', caption: 'The switch, the sessions to fix and the people still to fill in.' },
      },
      {
        text: 'Set the gender on the client’s or therapist’s profile, under All details. For many clients at once, tick them in the Clients list and choose Edit, Gender.',
        shot: { src: 'gender-rule-client.png', caption: 'Gender, under All details on the client’s profile.' },
      },
      {
        text: 'If the change affects sessions ahead, a pop-up lists them first: booked ones (with those starting soon called out), drafts and recurring sessions. Keep the booked ones and change the therapists one by one, or delete them from Clockify. Nothing changes until you press Save.',
        shot: { src: 'gender-rule-popup.png', caption: 'Setting a therapist to male, with one session inside 24 hours.' },
      },
      {
        text: 'Book as usual. Once you pick a female client, the male therapists move to a greyed-out group at the bottom of the list, so you only choose from who can take the session.',
        shot: { src: 'gender-rule-booking.png', caption: 'The therapists who can’t be picked are listed last, with the reason.' },
      },
      {
        text: 'To fix sessions that were already booked, open Appointments, pick the dates (such as Next 12 weeks) and click Has warnings. Open a session that says “Male therapist with a female client”, click Edit and pick another therapist.',
        shot: { src: 'gender-rule-warning.png', caption: 'The warning on a session booked before the rule.' },
      },
    ],
    situations: [
      { when: 'A gender isn’t set', shows: 'Nothing is checked for that person, and they can be booked with anyone. Settings counts them so you can fill them in.' },
      { when: 'You book or change a session to a male therapist with a female client', shows: 'It’s refused: pick another therapist. The same goes for recurring sessions, drafts, proposals, programs and the therapist assistant.' },
      { when: 'A booked session already breaks the rule', shows: 'It stays booked with a warning in Appointments, and a red outline on the calendar.' },
      { when: 'A draft or recurring session breaks the rule', shows: 'It stays in the list with the warning, but it isn’t published or made into new sessions until you change the therapist.' },
      { when: 'You look for a therapist in the Slot Finder', shows: 'Male therapists are under Can’t, with “Male therapist with a female client” as the reason.' },
      { when: 'A client keeps one therapist (Only them), and that therapist can’t see them under the rule', shows: 'Nobody fits. Change the kept therapist on the client’s Goals and Services first.' },
      { when: 'The rule is switched off', shows: 'No warnings and nothing is refused. The genders already filled in are kept.' },
    ],
  },
  {
    id: 'group-program-accounts',
    area: 'Scheduling',
    title: 'Book group program clients under one account',
    summary:
      'In a group program the clients are often booked under one shared account, and the therapist who runs it is booked separately. Put that account on the Group program accounts list and any number of clients can be booked under it at the same time without a double-booking warning.',
    who: 'Owners and admins for the list; the scheduling team for the sessions',
    needs: ['schedule.plan', 'settings.access'],
    steps: [
      {
        text: 'Go to Settings → Configuration → Scheduling rules and find Group program accounts. Under Add an account, pick the shared account from the staff list. It’s saved straight away, for everyone.',
        shot: { src: 'group-accounts-settings.png', caption: 'The shared account is on the list.' },
      },
      {
        text: 'Add each client’s session as usual, with the shared account as the therapist: a weekly recurring session, a draft or a booking. They can all be at the same time.',
        shot: { src: 'group-accounts-standing.png', caption: 'Three clients in one Monday group, none of them double-booked.' },
      },
      {
        text: 'To take an account off, click the bin beside it. If it has sessions at the same time as each other, the app says how many first. Nothing is cancelled: they’re just checked like any therapist’s again.',
        shot: { src: 'group-accounts-remove.png', caption: 'What taking the account off affects.' },
      },
    ],
    situations: [
      { when: 'Several clients are booked under an account on the list at the same time', shows: 'No double-booking warning and no dyad note: in booking, calendars, drafts, recurring sessions, programs and the Slot Finder.' },
      { when: 'The same client is booked twice at the same time under that account', shows: 'The double-booked warning: that’s still a mistake.' },
      { when: 'A group client is with another therapist at the same time', shows: '“Client already has a session then”, as usual.' },
      { when: 'The account has no weekly hours', shows: '“No hours set to check against”. It’s only a note, or add hours on the account’s profile.' },
      { when: 'A therapist who sees clients has two at once', shows: 'The usual check. Keep therapists off this list, and see Set who can be in a dyad.' },
    ],
  },
  {
    id: 'dyads',
    area: 'Scheduling',
    title: 'Set who can be in a dyad',
    summary:
      'A dyad is one therapist with two clients at the same time in a service that allows dyads (such as ABA Direct). Say on each client’s profile whether they can, and who said no. The app then stops calling a dyad double-booked, warns when someone who said no is paired, and suggests dyads on a sick day.',
    who: 'Scheduling team, admins and owners (edit clients, edit services)',
    needs: 'clients.edit',
    steps: [
      {
        text: 'Check which services allow dyads on the Services page. Click a service to open its details pane and toggle Can be a dyad. ABA Direct - Clinic and ABA Direct - In home are on by default; speech, OT, supervision and group programs stay one-on-one.',
        shot: { src: 'dyad-service.png', caption: 'The Can be a dyad switch in the service details pane.' },
      },
      {
        text: 'Open the client’s profile and go to the Preferences tab. On the Flags card, under Can be in a dyad, pick Yes, No (the parents said no) or No (a clinician said no), then click Save. Leave it Not set if nobody has said: that never counts as Yes.',
        shot: { src: 'dyad-profile.png', caption: 'The dyad setting on the Flags card.' },
      },
      {
        text: 'Book, draft or add recurring sessions as usual. When a therapist has two clients at once and both are Yes, the session reads Dyad instead of double-booked.',
        shot: { src: 'dyad-standing.png', caption: 'The Friday session is a dyad. The amber line is a separate warning about the therapist’s last day.' },
      },
      {
        text: 'Looking for who can take a client, the Slot Finder (and a proposal’s therapist list) says when a booked therapist could take them as a dyad, and with whom. There’s no setting on the therapist: decide each time.',
        shot: { src: 'dyad-slot-finder.png', caption: 'Booked with another client who can share: a dyad is possible.' },
      },
      { text: 'On a sick day, Sick-day cover suggests dyads when nobody is free. See Cover a sick day.' },
    ],
    situations: [
      { when: 'Both clients are Yes, in the same service that allows dyads (such as ABA Direct), at the same place, and one session lasts the whole of the other', shows: '“Dyad: two clients with this therapist”. Nothing to check.' },
      { when: 'Either client is marked No', shows: 'The double-booked warning, plus “Can’t be a dyad” and who said no. You can still save.' },
      { when: 'Either client is Not set', shows: 'The usual double-booked warning.' },
      { when: 'The sessions are in a service that doesn’t allow dyads (such as Speech, OT, Supervision or a group program), or are different services', shows: 'The usual double-booked warning.' },
      { when: 'The clients are in a group program, booked under a shared account', shows: 'No warning once the account is on the group list. See Book group program clients under one account.' },
      { when: 'The sessions only partly overlap, or are at different places', shows: 'The double-booked warning.' },
      { when: 'A third client is added at the same time', shows: 'The double-booked warning: a dyad is two clients.' },
      { when: 'You look for who can take a client and a therapist is booked with a client who could share in that service', shows: '“Could be a dyad with …” in the Slot Finder and the proposal’s therapist list. There’s no setting on the therapist: decide each time.' },
    ],
  },
  {
    id: 'client-flags',
    area: 'Scheduling',
    title: 'Flag a client who needs notice or keeps their therapist',
    summary:
      'Give notice before a change reminds you to tell the family. On each service you can list the client’s therapists and switch on Only them, so nobody else is suggested for that service. Sick-day cover still shows who else is free, in case the family agrees.',
    who: 'Scheduling team, admins and owners (edit clients)',
    needs: 'clients.edit',
    steps: [
      {
        text: 'Open the client’s profile and go to the Preferences tab. Under Flags, switch on Give notice before a change if the family wants to hear first. Nothing is saved yet: the card says “Not saved yet”.',
      },
      {
        text: 'Click Save on the card to keep it, or Cancel to put back what was there.',
      },
      {
        text: 'Go to the Goals and Services tab. Under Services and goals, click the pencil on a service and pick its therapists (only those who offer it are listed). Switch on Only them when nobody else should cover it. Click Save.',
        shot: { src: 'flags-profile.png', caption: 'A service with two therapists and Only them switched on.' },
      },
      {
        text: 'On a sick day, Sick-day cover suggests only the therapists you picked and reminds you to tell the family. If none of them can, Almost fits shows who else is free: ask the family, or cancel the session yourself.',
        shot: { src: 'flags-cover.png', caption: 'A flagged client’s session on the Sick-day cover page.' },
      },
    ],
    situations: [
      { when: 'You move a session, or change a recurring session’s day, time or therapist, for a client who needs notice', shows: '“Tell the family before changing this”.' },
      { when: 'A week draft moves a client who needs notice off their recurring session', shows: '“Moved from its recurring session: tell the family first” on the draft session.' },
      { when: 'You book, draft or add a recurring session with someone who isn’t kept', shows: '“Client keeps their therapist” and their names. You can still save.' },
      { when: 'The only therapist for a service leaves', shows: 'A red issue on the client’s Overview until you choose who takes over.' },
      { when: 'The service has no therapist listed with Only them on, or it’s a therapist assistant session', shows: 'Nothing: it doesn’t apply to that service.' },
    ],
  },
  {
    id: 'client-grouping',
    area: 'Scheduling',
    title: 'Keep siblings and therapies together',
    summary:
      'Link brothers and sisters so they are picked up at the same time, and say whether a client’s OT and speech stack with other sessions or take a day apart from ABA. Siblings can have any services before the pick-up, and arrive at different times, so nobody waits. The app warns; it never moves or blocks a session.',
    who: 'Scheduling team, admins and owners (edit clients)',
    needs: 'clients.edit',
    steps: [
      {
        text: 'Open the client’s profile and go to the Preferences tab. Under Flags, pick Session days if the family has asked: Stack on the same day, or OT and speech one day, ABA another. Under Siblings, link a brother or sister. Click Save (or Cancel to undo); once saved, the link shows on both profiles.',
        shot: { src: 'grouping-profile.png', caption: 'Session days and linked brothers and sisters on the Flags card.' },
      },
      {
        text: 'Open Weekly recurring sessions and pick To check. A session that breaks a setting says why when you open it.',
        shot: { src: 'grouping-standing.png', caption: 'A session picked up at a different time from his linked brothers and sisters.' },
      },
      {
        text: 'The sibling rule is on for the whole clinic. Owners and admins can turn it off in Settings, Configuration, Scheduling rules, under Keep siblings together.',
        shot: { src: 'grouping-setting.png', caption: 'The sibling rule in Settings → Scheduling rules.' },
      },
      {
        text: 'On a sick day, Sick-day cover says when a brother or sister also comes that day.',
        shot: { src: 'grouping-cover.png', caption: 'A sibling’s session on the Sick-day cover page.' },
      },
      { text: 'For a new client, Recommend schedule tries times that fit these settings first. Week drafts show the same warnings as recurring sessions.' },
    ],
    situations: [
      { when: 'A sibling who comes on fewer days (or as many) has a different last end that day', shows: '“Different pick-up from …” (Sibling apart). The one who comes more often is fine on their extra days.' },
      { when: 'One sibling is booked 10–11 and the other 11–12', shows: 'The same warning: back to back would leave a child waiting.' },
      { when: 'One sibling is booked 1–5 and the other 4–5', shows: 'Nothing: they’re picked up together, and arriving at different times is fine.' },
      { when: 'Stack is set and an OT or speech session stands alone', shows: '“Not next to another of their sessions” (Not stacked). A client with only one session that week is fine.' },
      { when: 'Split is set and OT or speech is on an ABA day', shows: '“On an ABA day: OT and speech go on another day” (Day split).' },
      { when: 'Split is set and OT and speech aren’t at the same time or back to back', shows: '“OT and speech aren’t in one visit” (Day split).' },
      { when: 'Keep siblings together is off in Settings', shows: 'No sibling warnings. The links stay, and Sick-day cover still says when a sibling comes that day.' },
      { when: 'You book or edit one session', shows: 'Nothing: these are checked on recurring sessions and week drafts.' },
      { when: 'You change a flag, Session days or Siblings and leave without saving', shows: 'Nothing is kept. The card says “Not saved yet” until you click Save or Cancel.' },
    ],
  },
  {
    id: 'time-off-requests',
    area: 'Staff',
    title: 'Ask for and approve time off',
    summary:
      'Therapists ask for days (or part of a day) away on the Time off page. The scheduling team approves or declines each request; approved time off shows on the calendars and warns when booking.',
    who: 'Therapists ask · Scheduling team, admins and owners approve',
    needs: ['time_off.request', 'time_off.approve'],
    steps: [
      {
        text: 'Therapist: open Time off in the menu (on the My time off tab if you see tabs). In My time off, click Request time off.',
        shot: { src: 'my-time-off.png', caption: 'My time off, with the Request time off button.' },
      },
      {
        text: 'Pick the type (Vacation, Sick leave, Personal, Training, Other) and the first and last day. For one day, turn on Part of the day to give the hours. Add a short note if it helps, but never health details. Click Send request.',
        shot: { src: 'request-time-off-dialog.png', caption: 'Request time off: type, first and last day, and an optional note.' },
      },
      {
        text: 'The request shows under My time off as “Waiting for approval”. Until it’s decided you can withdraw it.',
        shot: { src: 'my-time-off-waiting.png', caption: 'A request waiting for approval. The amber badge counts sessions already booked on those days.' },
      },
      {
        text: 'Scheduling team: the number on Team in the menu counts everything waiting (time off and new hours). Click Team, then Time off. On a phone the number is on More.',
        shot: { src: 'sidebar-count.png', caption: 'Team in the menu, open, with the number waiting on Time off.' },
      },
      {
        text: 'Open Time off (the Team requests tab opens first if you see tabs). Check each request’s badges (short notice, sessions booked then), then click Approve or Decline.',
        shot: { src: 'time-off-requests.png', caption: 'Requests waiting: two sent at short notice, one with sessions booked on those days.' },
      },
      {
        text: 'Approving asks what to do with the sessions booked then, and marks them “Therapist time off” (sick leave: “Therapist Cancellation”). Afterwards click Find cover to decide each one. The badge counts what’s left. See Sort out sessions while a therapist is away.',
        shot: { src: 'time-off-covered.png', caption: 'Three sessions are covered or moved, one was declined, and one still needs a decision.' },
      },
    ],
    situations: [
      { when: 'A request is approved or declined', shows: 'The therapist gets a notification in the bell and, if they want it, an alert on their phone. See Hear about changes to your schedule and time off.' },
      { when: 'A request starts sooner than the clinic’s notice days', shows: 'A red “Short notice (5 days)” badge. It’s a reminder only: you can still approve it.' },
      { when: 'The therapist has sessions booked during the time off', shows: 'An amber “2 sessions booked then” badge. When you approve, a pop-up lists them and marks the ticked ones; nothing is moved or cancelled.' },
      { when: 'Some of them are decided', shows: '“2 sessions to decide, 3 covered, 1 not covered”, and green once none are left.' },
      { when: 'Nothing is waiting', shows: '“All caught up” in the Requests card, and no number in the menu or on the Team requests tab.' },
      { when: 'Someone already decided the request', shows: '“Someone already decided this request. Reload the page.” Nothing changes.' },
      { when: 'A therapist’s account isn’t linked to their name', shows: '“Your account isn’t linked to Clockify yet.” An owner or admin links it from the staff profile’s Access tab.' },
    ],
  },
  {
    id: 'time-off-owner-approval',
    area: 'Staff',
    title: 'Enter a time-off request for the owner’s OK',
    summary:
      'When a therapist asks for time off by email or in person, enter it on their profile with the day they asked. It waits while you check with the owner, shows on the calendars as requested, and you approve or decline it when you hear back.',
    who: 'Scheduling team, admins and owners',
    needs: 'time_off.approve',
    steps: [
      {
        text: 'Open the therapist’s profile (Staff, then their name) and the Time off tab. In Now and upcoming, click Add time off.',
        shot: { src: 'owner-ok-tab.png', caption: 'The Time off tab, with Add time off.' },
      },
      {
        text: 'Pick the type and the first and last day. In Asked on, enter the day they asked, for example the date of their email (today if they asked today). Leave Owner’s approval on Waiting for approval, or pick Already approved if the owner has said yes. If it was asked too late, the form says “Short notice”. Click Add time off.',
        shot: { src: 'owner-ok-form.png', caption: 'Add time off: the day it was asked for, waiting for the owner, with a short-notice warning.' },
      },
      {
        text: 'The request waits under Waiting for approval, with its badges: short notice, and sessions already booked on those days. It also counts in the number on Team in the menu.',
        shot: { src: 'owner-ok-waiting.png', caption: 'A request waiting for the owner, sent at short notice.' },
      },
      {
        text: 'While it waits, the calendars mark those days in amber, “Time off requested”. You can still book them, but check with the team first.',
        shot: { src: 'owner-ok-calendar.png', caption: 'Staff view: an amber dashed “Time off requested” next to approved time off in red.' },
      },
      {
        text: 'When the owner answers, click Approve (it turns red on the calendars as Time off) or Decline (it moves to Past and declined and leaves the calendars). If sessions are booked then, approving lists them and marks the ticked ones “Therapist time off” (sick leave: “Therapist Cancellation”), ready for you to decide who covers them.',
        shot: { src: 'owner-ok-approved.png', caption: 'Approved and listed under Now and upcoming. The vacation below was asked for weeks earlier, so it has no short-notice badge.' },
      },
      {
        text: 'Optional: to record the day the owner said yes (for example the date of their email), open the row’s ⋯ menu, Edit, and fill in Approved on. Left empty, it’s the day it was approved in the app. The row then reads “Approved” with that date.',
        shot: { src: 'owner-ok-approved-on.png', caption: 'Edit time off: Approved on, the day the owner said yes.' },
      },
      {
        text: 'Approved or declined by mistake? Open the row’s ⋯ menu and click Move back to waiting (on the Time off page, Team requests tab: Back to waiting under Decided). It waits for approval again, and you can decide again.',
        shot: { src: 'owner-ok-back-to-waiting.png', caption: 'The ⋯ menu of approved time off, with Move back to waiting.' },
      },
    ],
    situations: [
      { when: 'It was asked fewer days ahead than the clinic’s notice days (usually 14)', shows: 'A red “Short notice (5 days)” badge on the row, and a warning in the form. A reminder only: you can still approve it.' },
      { when: 'It was asked weeks ago but you enter it today', shows: 'Set Asked on to the real date: the notice is counted from it, so there’s no warning.' },
      { when: 'Asked on is after today', shows: '“The day it was asked for can’t be after today.” The button stays off.' },
      { when: 'The owner says no', shows: 'Decline: it’s kept under Past and declined with who declined it, and no longer shows on the calendars.' },
      { when: 'The owner said yes days ago, by email', shows: 'Pick Already approved and enter that day in Approved on (optional). Left empty, it’s the day you approve it in the app.' },
      { when: 'You book a session on a day with a request waiting', shows: 'The session form says “Therapist asked for this day off… check with the team before booking”. You can still save.' },
    ],
  },
  {
    id: 'audit-log',
    area: 'Admin',
    title: 'Find something in the audit log',
    summary: 'The audit log records every sign-in and every time protected records are viewed or changed. The tabs and the Filter button narrow it to what you’re looking for.',
    who: 'Owners and admins only',
    needs: ['audit.read', 'settings.access'],
    steps: [
      {
        text: 'Open Settings, then Organization, then Audit log. The newest events are on top.',
        shot: { src: 'audit-log.png', caption: 'The audit log with its tabs and Filter button.' },
      },
      {
        text: 'Pick a tab. Changes: something was added, edited, sent or removed. Views: something was only looked at, searched or downloaded. Sign-ins & access: signing in and out, accounts, invites and roles.',
        shot: { src: 'audit-log-changes.png', caption: 'Only the changes.' },
      },
      {
        text: 'To narrow it more, click Filter and pick When, User, Event, Result, Record or IP address.',
        shot: { src: 'audit-log-filter.png', caption: 'What the audit log filters on.' },
      },
      { text: 'Each filter shows as a chip. Click the chip to change it, or its X to remove it. The tabs and filters stay on top as you scroll.' },
      {
        text: 'To see what a value was before, click Field changes. Each row is one field that was added, changed or removed, with its old and new value.',
        shot: { src: 'audit-log-field-changes.png', caption: 'Each changed field, with what it was and what it became.' },
      },
      {
        text: 'To follow one record, paste its key into Search by record key, or click the key in any row. A client’s or therapist’s key is the last part of their profile’s address, and brings up what belongs to them too.',
        shot: { src: 'audit-log-record-key.png', caption: 'Every change to one session.' },
      },
    ],
    situations: [
      { when: 'You want to know who changed something', shows: 'Click Changes, then filter When to the days you have in mind.' },
      { when: 'You want what one person did', shows: 'Filter User and type part of their email. It works together with the tab.' },
      { when: 'Nothing matches', shows: '“No events match these filters”, with a button that clears the filters and goes back to All.' },
      { when: 'You click Export', shows: 'The file can hold every event that matches the tab and the filters, up to 10,000.' },
      { when: 'A field change reads “(not kept)”', shows: 'It was a note, a description or a password. The change is listed, but its text is never copied into the log.' },
      { when: 'A change was made before field changes were recorded', shows: 'It’s under Events only: its old value wasn’t kept.' },
      { when: 'You want to delete old events', shows: 'You can’t: the log can’t be edited or deleted by anyone.' },
    ],
  },
  {
    id: 'find-settings',
    area: 'Admin',
    title: 'Find your way around Settings',
    summary:
      'Settings holds everything owners and admins set up for the clinic, in two areas: Organization (users, roles, sign-in security, the audit log and scheduled jobs) and Configuration (scheduling rules, holidays, notifications, Clockify names and Ask VitalHIS). Each area has its own menu beside the page.',
    who: 'Owners and admins only',
    needs: 'settings.access',
    steps: [
      {
        text: 'Click Settings at the bottom of the menu and pick an area: Organization or Configuration.',
        shot: { src: 'settings-menu.png', caption: 'Settings, open beside the menu.' },
      },
      {
        text: 'The settings menu opens beside the page, with the two areas on top and the open area’s pages in groups. Click a page to open it; the one you’re on is highlighted.',
        shot: { src: 'idle-sign-out-setting.png', caption: 'Organization: People & access, and Security & data.' },
      },
      {
        text: 'To switch area, click Organization or Configuration at the top of the settings menu.',
        shot: { src: 'settings-configuration.png', caption: 'Configuration: Scheduling rules, with its settings two to a row.' },
      },
      {
        text: 'Long pages have a Jump to bar that stays at the top: click a section to go straight to it. The one you’re reading is blue. On Roles & access it’s a list to pick from, and Discard and Save changes stay beside it.',
      },
      {
        text: 'Not sure what a setting does? Point at the ⓘ beside its name (tap it on a phone). It says what it does and what you can put in.',
      },
      {
        text: 'On Cancellations, Invoices and Clockify names, nothing changes while you type. As soon as something is different, Cancel and Save changes show at the top: Save changes keeps everything you edited on the page, Cancel puts it all back.',
        shot: { src: 'settings-save.png', caption: 'Something was edited: it isn’t saved until you click Save changes.' },
      },
      {
        text: 'Not sure where something is? Type in Search settings: it finds pages in both areas, and says which area and group each is in. Press Esc to clear it.',
        shot: { src: 'settings-search.png', caption: 'Searching “audit” from Configuration finds the Audit log.' },
      },
    ],
    situations: [
      { when: 'You aren’t an owner or admin', shows: 'Settings isn’t in your menu, and its pages say you don’t have access. Admin (no billing) can’t be given it either.' },
      { when: 'You open an old link to Users, Roles & access or the Audit log', shows: 'It opens the same page inside Settings.' },
      { when: 'You’re on a phone', shows: 'The settings menu becomes one list above the page, with every page by area. Settings are one below the other, and the Jump to bar slides sideways.' },
      { when: 'You leave a page with changes you haven’t saved', shows: 'It asks whether to discard them. Cancel keeps you on the page.' },
      { when: 'Something you typed can’t be saved', shows: 'Its box is red, and Save changes can’t be clicked until it’s fixed.' },
      { when: 'The search matches nothing', shows: '“No settings match” under the box.' },
    ],
  },
  {
    id: 'idle-sign-out',
    area: 'Admin',
    title: 'Change when people are signed out for inactivity',
    summary:
      'The app signs people out when nobody has used it for a while, so client information doesn’t stay on an empty desk. It starts at 15 minutes. Owners and admins can make it longer for the whole clinic, or turn it off while setting the app up.',
    who: 'Owners and admins',
    needs: 'settings.access',
    steps: [
      {
        text: 'Open Settings, choose Organization, then Sign-in security. Pick a time under Time without activity. It is saved right away, for everyone.',
        shot: { src: 'idle-sign-out-setting.png', caption: 'Settings → Organization → Sign-in security.' },
      },
      {
        text: 'To turn it off, pick Off and confirm. Do this only while setting up: a computer left open then shows client information to anyone.',
        shot: { src: 'idle-sign-out-confirm.png', caption: 'Turning it off asks first.' },
      },
      {
        text: 'While it’s off, the page shows a warning. Pick a time again before the clinic uses the app every day.',
        shot: { src: 'idle-sign-out-off.png', caption: 'The reminder while it is off.' },
      },
    ],
    situations: [
      { when: 'Nobody has touched the app for almost that long', shows: '“You’ll be signed out in 1 minute because of inactivity.” Click Stay signed in, or just move the mouse.' },
      { when: 'You have several tabs open', shows: 'Using one tab keeps all of them signed in.' },
      { when: 'You change the time while people are signed in', shows: 'It counts for them too. Tabs already open follow within a few minutes.' },
      { when: 'It’s off', shows: 'You stay signed in until you sign out or close the browser. There is no daily limit.' },
      { when: 'A time is set and you’ve been signed in for 12 hours', shows: 'The sign-in page opens by itself and says your session ended, even if you were active. Sign in to go back to the page you were on.' },
      { when: 'The internet or the app is down when you open a page', shows: '“Can’t reach the server”. It keeps trying, and the page opens by itself once it’s connected.' },
      { when: 'You sign in again after being signed out', shows: 'Every tab goes back to the page it was on, with fresh information. You only sign in on one of them.' },
      { when: 'You click Sign out yourself', shows: 'The next time you sign in, that tab opens on the calendar.' },
      { when: 'Someone else signs in on that browser', shows: 'All tabs start on the calendar, not at the pages you had open.' },
    ],
  },
  {
    id: 'notice-rule',
    area: 'Admin',
    title: 'Set the notice rule',
    summary:
      'The clinic asks for two weeks’ notice for time off and new hours. The number of days is a clinic setting: requests sent later are marked “Short notice”, and new hours can’t start sooner.',
    who: 'Owners and admins',
    needs: 'settings.access',
    steps: [
      {
        text: 'Open Settings in the menu and choose Configuration. Scheduling rules opens first.',
        shot: { src: 'settings-configuration.png', caption: 'Settings → Configuration → Scheduling rules.' },
      },
      {
        text: 'In Notice days, type the number of days (0 to 90). 14 is two weeks; 0 turns the rule off. Cancel and Save appear beside the box: click Save (or press Enter), and “Settings saved” confirms it.',
        shot: { src: 'settings-notice.png', caption: 'Notice days, set to 14.' },
      },
    ],
    situations: [
      { when: 'A time-off request comes in with less notice', shows: 'A red “Short notice” badge on the request, for the scheduling team only. Therapists can still send it.' },
      { when: 'A therapist sends new hours', shows: 'The start date can’t be earlier than today plus the notice days. The form shows the earliest start; the server refuses earlier ones.' },
      { when: 'You type a number outside 0–90', shows: 'The box goes back to the saved number. Nothing is saved.' },
    ],
  },
  {
    id: 'holidays',
    area: 'Admin',
    title: 'Add a clinic holiday',
    summary:
      'Settings → Holidays keeps one list of closed days for the whole clinic or one location, all day or part of it. Each client’s recurring sessions then go on the schedule with the holiday status, not billed. Nothing else can be booked, moved or published during a holiday, Slot Finder skips it, and the calendar shows it. Sessions already booked are never changed automatically.',
    who: 'Owners and admins',
    needs: 'settings.access',
    steps: [
      {
        text: 'Open Settings in the menu, choose Configuration, then Holidays. You see the list of upcoming and past holidays, with how many sessions are still booked on each upcoming one.',
        shot: { src: 'holidays-list.png', caption: 'Settings → Holidays, showing upcoming holidays and sessions still booked.' },
      },
      {
        text: 'Click Add holiday. Enter the name and date, and pick Whole clinic or one location. Turn off Closed all day to close for part of the day: type the From time, and leave Until end of day on or turn it off to type a To time. For a holiday on the same date each year, turn on Every year. Click Add holiday.',
        shot: { src: 'holidays-add.png', caption: 'The Add holiday dialog.' },
      },
      {
        text: 'If sessions were already booked before you added the holiday, click Mark as Holiday beside that holiday to mark them all with the Holiday status. Sessions booked before are never marked automatically, and marking changes billing only if the cancellation policy is on.',
        shot: { src: 'holidays-mark.png', caption: 'Marking sessions still booked on a holiday.' },
      },
      {
        text: 'Open the Calendar: the closed day or hours are shaded with the holiday’s name. Whole-clinic holidays cover in-home and online sessions too. Sessions booked directly in Clockify aren’t stopped.',
        shot: { src: 'holidays-calendar.png', caption: 'The calendar showing a clinic holiday.' },
      },
      {
        text: 'Each client’s recurring sessions stay on the schedule that day. In a draft week, open one to see the status it gets when published. It isn’t billed, and the therapist is free. There is nothing to do.',
        shot: { src: 'holidays-draft.png', caption: 'A draft session on New Year’s Day: Holiday, not billed.' },
      },
      {
        text: 'To book one yourself, click New session as usual. When the clinic is closed then, the form says so: click Book as Holiday beside the message, then Book. It sets the Holiday status and switches Billable off for you.',
        shot: { src: 'holidays-book.png', caption: 'Booking a session at a time the clinic is closed.' },
      },
    ],
    situations: [
      { when: 'Someone tries to book a session on a holiday', shows: 'It can only be saved as a holiday: click Book as Holiday in the form, or pick that status. It isn’t billed. With any other status, booking is refused with “The clinic is closed then” and the holiday name.' },
      { when: 'A session that repeats weekly crosses a holiday', shows: 'The session on the holiday is saved as a holiday, not billed. The rest are booked as usual.' },
      { when: 'A draft week has a holiday', shows: 'Recurring sessions show the holiday status and the note “Clinic closed: goes on the schedule as a holiday, not billed”. Publishing saves them so. A session that isn’t recurring gets a warning and isn’t published: remove it, and book it with New session as a holiday if you want to keep it.' },
      { when: 'A week you’re planning has no sessions on the holiday', shows: 'Open the week and click Add missing recurring. They’re added as a holiday.' },
      { when: 'Publishing says Clockify has no holiday choice', shows: 'Add the holiday status to the Session Status field in Clockify, with the name in Settings → Clockify names, then publish again.' },
      { when: 'Someone tries to move an existing session onto a holiday', shows: 'Saving is refused with “The clinic is closed then” and the holiday name.' },
      { when: 'Sessions were already booked before the holiday was added', shows: 'They stay as they are until you mark them from Settings → Holidays. Marking sets their status to Holiday and changes billing only if the cancellation policy is on.' },
      { when: 'The clinic is closed for only half a day', shows: 'Only sessions overlapping those hours are blocked and marked; the rest of the day stays open.' },
      { when: 'Only one location is closed', shows: 'Only sessions at that location are blocked and shown as closed. Whole-clinic holidays cover in-home and online sessions too.' },
      { when: 'A holiday moves each year, like Good Friday', shows: 'Leave Every year off and add it each year. Every year is for fixed dates only.' },
      { when: 'You remove a holiday', shows: 'The day opens up for booking again. Sessions that have the holiday status keep it: change their status to have them.' },
    ],
  },
  {
    id: 'session-type',
    area: 'Calendar and sessions',
    title: 'Say if a session is recurring, one-time or coverage',
    summary:
      'Each appointment has a Session type. Recurring is the client’s regular weekly session, One-time is just that day, and Coverage is a therapist standing in for someone else. From it the app knows which clients need a new therapist when someone leaves, and doesn’t repeat one-offs the next week.',
    who: 'Scheduling team, admins and owners (anyone who can book or edit appointments)',
    needs: ['appointments.create', 'appointments.edit'],
    steps: [
      {
        text: 'Booking a session just for that day? Leave Session type on One-time. If there’s a reason, such as a time change that week, add it as a note on the appointment afterwards.',
      },
      {
        text: 'Someone standing in? Choose Coverage. Covering for fills in with the therapist who has that client’s recurring session then. Change it if it’s someone else, or leave Not known.',
        shot: { src: 'session-type-form.png', caption: 'Booking coverage: the app suggests who is being covered.' },
      },
      {
        text: 'A weekly session? Switch on Repeats, or open the appointment and click Add to recurring sessions. Its type is then Recurring by itself.',
      },
      {
        text: 'To see a session’s type, click it. For coverage it also says for whom.',
        shot: { src: 'session-type-details.png', caption: 'Appointment details: coverage for Alex Rivera.' },
      },
      {
        text: 'To find them, open Appointments and filter or group by Session type. To set several at once, tick them, click Edit sessions and switch on Session type.',
        shot: { src: 'session-type-table.png', caption: 'Last week, grouped by Session type.' },
      },
    ],
    situations: [
      { when: 'You give one day of a recurring session to another therapist', shows: 'Coverage, for the therapist who usually has it. You don’t need to set it.' },
      { when: 'You move one day of a recurring session', shows: 'It stays Recurring and says where it moved from.' },
      { when: 'A session belongs to a recurring session', shows: 'Its type can’t be picked by hand.' },
      { when: 'You start a draft from last week or an earlier draft', shows: 'One-time sessions are left out, and coverage goes back to the therapist who was covered. The message says how many. Clients who stopped service are left out too.' },
      { when: 'The week was duplicated in Clockify and coverage came along', shows: 'The warning “Coverage again” on that session. Give it back to the usual therapist, or leave it if the cover carries on.' },
      { when: 'A session was booked in Clockify without a type', shows: 'Not set. Pick one when you edit it.' },
    ],
  },
  {
    id: 'calendar-hours',
    area: 'Calendar and sessions',
    title: 'See every session at once, or the full day',
    summary:
      'Calendars open on the hours that have sessions, so an afternoon session isn’t left below the screen. Full day brings back 7 AM to 8 PM. If something still doesn’t fit, the calendar tells you.',
    who: 'Anyone who can see the calendar',
    needs: ['appointments.read', 'appointments.read_own'],
    steps: [
      {
        text: 'Open Calendar in Day or Week. It starts near the first session and ends near the last one, and the hours get taller or shorter to fit your screen. The Schedule and Recurring sessions tabs of a client or therapist do the same.',
        shot: { src: 'calendar-fitted.png', caption: 'A week that fits: 9 AM to 6 PM.' },
      },
      {
        text: 'To see the empty hours too, for example to book an evening session, click Full day above the calendar. Click it again to go back.',
        shot: { src: 'calendar-full-day.png', caption: 'Full day on: 7 AM to 8 PM.' },
      },
      {
        text: 'If a button such as “1 more below, 3 PM” shows on the calendar, there are sessions out of sight. Click it to go to the nearest one.',
        shot: { src: 'calendar-more-below.png', caption: 'A client’s Monday session is further down.' },
      },
    ],
    situations: [
      { when: 'The hours are different from week to week, or from person to person', shows: 'They follow the sessions shown. For the same hours every time, switch on Full day: the app remembers it in this browser, for every calendar.' },
      { when: 'Nothing is booked', shows: 'The full day, 7 AM to 8 PM.' },
      { when: 'A session is before 7 AM or after 8 PM', shows: 'It is always shown: Full day gets longer to fit it.' },
      { when: 'You search or filter', shows: 'The hours follow the sessions that are left.' },
      { when: 'You want to drag a session to an hour that isn’t shown', shows: 'Click Full day first, or type the time in the form.' },
    ],
  },
  {
    id: 'filter-calendar',
    area: 'Calendar and sessions',
    title: 'Show only some sessions on the calendar',
    summary:
      'Filter narrows any calendar to the sessions you want to see: one location, only recurring sessions, only cancelled ones, and so on. Advanced combines conditions, and Views keeps the ones you use often. They are in the same place on the Schedule, Staff view and Client view.',
    who: 'Anyone who can see the calendar',
    needs: ['appointments.read', 'appointments.read_own'],
    steps: [
      {
        text: 'Open Calendar and click Filter, next to the search box (or press F). Pick what to filter by: location, session type, status, setting, discipline, service, staff, client or room.',
        shot: { src: 'calendar-filter-fields.png', caption: 'What you can filter by.' },
      },
      {
        text: 'Tick one or more values. The number beside each is how many sessions have it in the dates shown. Tick two locations to see both; add another field to narrow it further.',
        shot: { src: 'calendar-filter-values.png', caption: 'One location ticked.' },
      },
      {
        text: 'Each filter shows as a chip under the toolbar. Click the chip to change it, its × to remove it, or Clear all to see everything again. In Staff view and Client view, only the people with a matching session stay listed.',
        shot: { src: 'calendar-filter-chips.png', caption: 'Staff view, filtered to one location.' },
      },
      {
        text: 'For more than ticking values, click Advanced (or press Shift and F). Add condition picks a field and how to compare it, such as “is not”. All means every condition must be true, Any means one is enough, and Add group makes a set of its own. Nothing changes until you click the blue Show button.',
        shot: { src: 'calendar-advanced.png', caption: 'Everything that isn’t at one location.' },
      },
      {
        text: 'To use the same filters again, click Views (or press V), then Save current view, and give it a name. Click the name to get it back. The star makes it the one the calendar opens with; the bin deletes it.',
        shot: { src: 'calendar-views.png', caption: 'A saved view, on now.' },
      },
      {
        text: 'On a phone, Filter opens from the bottom of the screen. Tick what you want, then tap the blue Show button. Advanced, Views and the other switches are under Options.',
        shot: { src: 'calendar-filter-phone.png', caption: 'Filtering on a phone.' },
      },
      { text: 'Click Key, on the right above the calendar, to see what the outlines, symbols and shading mean.' },
    ],
    situations: [
      { when: 'A field isn’t in the list', shows: 'All the sessions shown are the same in it, so there is nothing to choose. Look at a longer range, or clear another filter.' },
      { when: 'Not set', shows: 'The sessions with nothing in that field, for example no room.' },
      { when: 'You filter by status Cancelled', shows: 'Only the cancelled sessions. The totals say 0 sessions and how many are cancelled, because cancelled sessions add no hours.' },
      { when: 'You filter Staff view or Client view by a person’s name', shows: 'They stay listed even with no sessions that week.' },
      { when: 'You want the clients whose weekly goal isn’t met', shows: 'Client view: Filter, then Weekly goal. Only for those who plan the schedule.' },
      { when: 'A filter is on', shows: 'The totals say (filtered) and count only what is shown. Weekly goals and hours goals still count every session.' },
      { when: 'You leave the page', shows: 'The filters are cleared, unless you saved them under Views. A view with the star is on again when you come back.' },
      { when: 'You save a view', shows: 'It keeps the filters, Day or Week (or Month, Agenda), and the Only with sessions switch. It doesn’t keep the dates or what you typed in the search. Only you see your views, and the Schedule, Staff view and Client view each have their own.' },
      { when: 'You use Filter while an advanced filter is on', shows: 'The new choice replaces the advanced filter.' },
      { when: 'You’re on a client’s or therapist’s Schedule tab, or on Recurring sessions', shows: 'Filter and Advanced work the same there. Views are only for the booked sessions on the Calendar pages.' },
    ],
  },
  {
    id: 'move-sessions',
    area: 'Calendar and sessions',
    title: 'Move, stretch or duplicate a session on the calendar',
    summary:
      'Drag a session to another time or day, or drag its edge to make it longer or shorter. Right-click it for more, such as Duplicate. The form opens beside the calendar, and nothing changes until you save it there.',
    who: 'Anyone who can edit appointments. Duplicate needs the right to create sessions; giving a session to another therapist needs the rights to create and delete them',
    needs: 'appointments.edit',
    steps: [
      {
        text: 'Open Calendar, or the Schedule tab of a client or therapist. Hold the mouse button on a session and drag it to its new time or day. The faded card shows where it was; the outlined one shows where it would go. In Staff view, drop it on another therapist’s row to give it to them.',
        shot: { src: 'move-session-drag.png', caption: 'Dragged from Tuesday to Thursday, not saved yet.' },
      },
      {
        text: 'To change how long it is, drag its top edge up or down to change the start, or its bottom edge to change the end. A small line shows on both edges when you point at the card. Times go by quarter hours. Edges can be dragged where the calendar shows hours: Day and Week in the Schedule and on profiles, and Day in Staff view.',
        shot: { src: 'move-session-stretch.png', caption: 'A draft session stretched upwards from its top edge. Red: outside the therapist’s hours.' },
      },
      {
        text: 'Check the form beside the calendar. It shows the old and the new time, and any warning. You can keep dragging, or type the times there. Click Save changes to save it, or Cancel to put it back how it was.',
      },
      {
        text: 'Right-click a session for its menu: Open details, Edit, Duplicate, the client’s and therapist’s profiles, and Delete.',
        shot: { src: 'move-session-menu.png', caption: 'The right-click menu of a session.' },
      },
      {
        text: 'To repeat a session on another day, click Duplicate. Drag the copy to its day and time, then click Book. Do it again for each other day.',
        shot: { src: 'move-session-duplicate.png', caption: 'A copy of Tuesday’s session, dragged to Thursday.' },
      },
      {
        text: 'Draft sessions work the same (Plan schedules): switch on Draft, then drag, stretch or duplicate them. Click Save, or Add session for a copy. Nothing goes to Clockify until the week is published.',
      },
      {
        text: 'Right-click an empty time to book a new session there. Anywhere else in the app, right-click has Back, Forward, Reload, Search and Keyboard shortcuts.',
        shot: { src: 'move-session-empty.png', caption: 'Right-click on an empty time.' },
      },
    ],
    situations: [
      { when: 'You change your mind while dragging', shows: 'Press Esc before letting go: the session goes back and no form opens.' },
      { when: 'The session belongs to a recurring session', shows: 'After Save changes the app asks which events to change, as when you edit it.' },
      { when: 'It would clash with something', shows: 'The form shows the same warnings as always, and the button says Save anyway. A closed day or a full room can’t be saved.' },
      { when: 'The copy is still on top of the original', shows: 'Book stays off until you move the copy to another time, day or therapist.' },
      { when: 'You duplicate a session that repeats, or was cancelled', shows: 'The copy is an ordinary one-off session. For the same time every week, use Add to recurring sessions instead.' },
      { when: 'You click another session before saving', shows: 'The app asks whether to discard your unsaved changes.' },
      { when: 'A session won’t drag', shows: 'It is locked in Clockify, its timer is still running, or it is a draft in a week marked ready (click Back to draft first). The usual week of recurring sessions can’t be dragged either.' },
      { when: 'You drag a draft session', shows: 'It stays in its own week. After saving, a message and a red outline say if there is something to check at the new time.' },
      { when: 'You are on a phone or tablet', shows: 'Dragging is for a mouse or trackpad. Tap the session, then Edit or Duplicate.' },
      { when: 'You need the browser’s own menu', shows: 'Hold Shift and right-click. It also still opens on text boxes, links and selected text.' },
    ],
  },
  {
    id: 'session-status',
    area: 'Calendar and sessions',
    title: 'Mark a session cancelled, no-show or to be confirmed',
    summary:
      'Use Session Status to record when a session didn’t happen, won’t happen or still needs confirming. Nobody needs to mark each session completed—only mark the exceptions.',
    who: 'Owners, admins and schedulers (anyone who can edit appointments)',
    needs: 'appointments.edit',
    steps: [
      {
        text: 'Open Appointments (or click a session on the calendar), click the row to open its details, and click Edit. Pick the Status (such as No Show, a cancellation option, or To Be Confirmed) and click Save changes.',
        shot: { src: 'session-status-edit.png', caption: 'Editing a session’s Status in the appointment edit sheet.' },
      },
      {
        text: 'To update several sessions at once, tick their rows on the Appointments table, click Edit sessions, switch on Status, pick the new status and click Update.',
      },
      {
        text: 'The status appears in the Status column on the Appointments list and on each session in the calendar.',
        shot: { src: 'session-status-list.png', caption: 'Session statuses shown in the Appointments list.' },
      },
      {
        text: 'Use Filter → Status on the Appointments page to narrow the list to cancelled, no-show, unconfirmed or scheduled sessions.',
      },
    ],
    situations: [
      {
        when: 'An upcoming session is set to Completed or left blank',
        shows: 'It shows as Scheduled until the session ends.',
      },
      {
        when: 'Nobody marks a finished session Completed',
        shows: 'Once the session ends, a blank status shows as Completed automatically.',
      },
      {
        when: 'A session has old tags in Clockify',
        shows: 'Nothing: the app doesn’t show or use tags. Set the Session Status instead. The tags stay on the session in Clockify.',
      },
      {
        when: 'A session without a status is on a cancellation fee service',
        shows: 'It shows as Cancelled.',
      },
      {
        when: 'A session is marked cancelled',
        shows: 'The therapist counts as free at that time in Slot Finder, Sick-day cover and schedule checks.',
      },
      {
        when: 'You change a session’s status to a cancellation',
        shows: 'Only the status changes when the cancellation policy is off. When the policy is on, billing and the service update automatically.',
      },
    ],
  },
  {
    id: 'cancellations',
    area: 'Calendar and sessions',
    title: 'See who cancelled, and who still has a free one',
    summary:
      'Cancellations shows each month’s cancelled and missed sessions: the client’s, the therapist’s, and who still has their free emergency cancellation. It only shows things: a session is changed from its details, as anywhere else.',
    who: 'People who can see everyone’s sessions',
    needs: 'appointments.read',
    prereqs: [{ text: 'It reads each session’s Session Status, so a cancelled session needs its status.', guide: 'session-status' }],
    steps: [
      {
        text: 'Open Cancellations under Sessions in the menu. Pick the month with the arrows, or click it in By month. The number on the left is how many clients still have their free emergency cancellation.',
        shot: { src: 'cancellations-charts.png', caption: 'A month’s free emergency cancellations, and the last twelve months.' },
      },
      {
        text: 'The list has every client with a session that month: whether theirs is Available or Used, the day it was used, and how many late ones were charged. The small bars are the last twelve months. Click a heading to sort.',
        shot: { src: 'cancellations-free-list.png', caption: 'Who used theirs, and when.' },
      },
      {
        text: 'Pick another kind beside the month: All cancellations, Late, No show, By the therapist or Enough notice. The number is how many there are that month.',
        shot: { src: 'cancellations-kinds.png', caption: 'The kinds, with how many of each.' },
      },
      {
        text: 'By the therapist shows what was decided for each session. Click one that says Needs a decision to open it and decide.',
        shot: { src: 'cancellations-therapist.png', caption: 'The therapist’s cancellations, and what happened to each.' },
      },
      {
        text: 'Click a client’s name for all their cancellations, of every kind, over the twelve months. Click one of them to open the session.',
        shot: { src: 'cancellations-client.png', caption: 'One client’s cancellations.' },
      },
    ],
    situations: [
      { when: 'A client isn’t in the free emergency list', shows: 'They have no session that month, or not in the service you picked.' },
      { when: 'You look at an earlier month', shows: 'Not used instead of Available: an unused one doesn’t carry over.' },
      { when: 'A client can have more than one free per month', shows: 'How many are left, such as 1 left. The number per month is in Settings → Cancellations.' },
      { when: 'A therapist’s cancellation has a dash under What happened', shows: 'They cancelled more than a week ago and nothing was recorded.' },
      { when: 'The clinic was closed that day', shows: 'Nothing here: nobody cancelled those.' },
      { when: 'You can’t see what is billable', shows: 'No Charged column, and no Charged or Not charged on a session.' },
      { when: 'You’re on a phone', shows: 'Cards instead of a table. Show charts and Search and filter open the rest.' },
    ],
  },
  {
    id: 'cancellation-policy',
    area: 'Calendar and sessions',
    title: 'Let the session status set the billing',
    summary:
      'When the cancellation policy is on, picking a Session Status in this app also sets whether the session is billed and switches to the matching cancellation fee service when needed. It is off by default, and changes made in Clockify never trigger it.',
    who: 'Owners and admins for the settings; owners, admins and schedulers for picking a status',
    needs: ['appointments.edit', 'settings.access'],
    prereqs: [{ text: 'Know how to set a session’s status in Appointments or on the calendar.', guide: 'session-status' }],
    steps: [
      {
        text: 'Open Settings → Cancellations and check the two status lists: the ones that are never billed (such as more than 24 hours’ notice, or therapist cancellations) and the late ones that charge a fee (such as less than 24 hours’ notice or No Show).',
        shot: { src: 'cancellation-settings.png', caption: 'Settings → Cancellations: the policy switch and status lists.' },
      },
      {
        text: 'Set how many free emergency cancellations each client gets per calendar month (and whether one free cancellation covers the whole day or one session), and check which Cancellation Fee service replaces each regular service.',
        shot: { src: 'cancellation-fees.png', caption: 'Free monthly allowance and the fee service mapping.' },
      },
      {
        text: 'Switch the cancellation policy on, then click Save changes at the top. Nothing you changed on the page applies before that.',
      },
      {
        text: 'Open a session (or bulk-edit sessions), pick a status, and read the line under the status picker before you save—it tells you whether the session will be free, billed with a fee service, not billed, or restored.',
        shot: { src: 'cancellation-preview.png', caption: 'The preview line and the tick box under Status before saving.' },
      },
      {
        text: 'For a late cancellation or no-show, check the box Use the free emergency cancellation. It is ticked by itself when the client still has one that month. Untick it to charge the fee and keep the free one for later in the month. To change your mind later, open the session again and tick or untick it: the status stays as it is.',
        shot: { src: 'cancellation-unticked.png', caption: 'Unticked: the fee applies and the client keeps the free one.' },
      },
      {
        text: 'Save, and read the pop-up. It says whether the free one was used or the fee was charged, and how many are left that month. Click OK to close it.',
        shot: { src: 'cancellation-popup.png', caption: 'The pop-up after saving.' },
      },
    ],
    situations: [
      {
        when: 'A client has their first late cancellation or no-show this month',
        shows: 'The session keeps the status you picked and shows (Free) after it. It’s marked not billed, and the service stays as it was. In Clockify, its Free Emergency Cancellation switch is on.',
      },
      {
        when: 'You look for Free Emergency Cancellation in the Status list',
        shows: 'It isn’t there any more: pick the late cancellation or No Show, and use the box. Older sessions that have it still count as free.',
      },
      {
        when: 'Someone turns the switch on in Clockify',
        shows: 'It counts after the next sync, if the session has a late cancellation or no-show status. The billing isn’t changed: set it in Clockify, or use the box here instead.',
      },
      {
        when: 'The client has none left this month',
        shows: 'The box can’t be ticked and says which day the free one was used. The session is marked billed and switched to the matching Cancellation Fee service (whose 50% rate lives in Clockify).',
      },
      {
        when: 'A client has two late cancellations on the same day',
        shows: 'When free cancellations cover the day, both are covered by that one free cancellation; when set to one session, the second one uses the fee service.',
      },
      {
        when: 'You change the status of several sessions at once',
        shows: 'One box covers them all: each client who still has a free one uses it. The pop-up lists which clients used theirs and which were charged.',
      },
      {
        when: 'You change the therapist and the status in the same save',
        shows: 'The policy isn’t applied, and a line under the status says so. Save the status on its own to use it.',
      },
      {
        when: 'You picked a cancellation status by mistake and change it back',
        shows: 'Picking a normal status (such as Completed) restores the original service and billing from before the cancellation.',
      },
      {
        when: 'You changed the service or billing yourself',
        shows: 'Your manual choice wins—the policy will not overwrite it, and changing the status later will not undo your manual edit.',
      },
      {
        when: 'A fee is due, but there is no matching fee service for that client',
        shows: 'The preview warns you, and billing and the service stay as they were.',
      },
      {
        when: 'A session’s status is changed in Clockify instead of this app',
        shows: 'Clockify sync brings in the status only; the cancellation policy never runs on Clockify changes.',
      },
    ],
  },
  {
    id: 'name-rules',
    area: 'Admin',
    title: 'Set how the app reads Clockify names',
    summary:
      'Clockify can’t say which service is the therapist assistant’s, which sessions were cancelled, or where a session is. The app reads these from service and Session Status names, using rules the clinic sets in Settings.',
    who: 'Owners and admins',
    needs: 'settings.access',
    steps: [
      {
        text: 'Open Settings in the menu, choose Configuration, then Clockify names. Each box shows what the app looks for today.',
        shot: { src: 'name-rules-names.png', caption: 'Name rules: the assistant’s service, cancellations, other fees and Session Statuses.' },
      },
      {
        text: 'Therapist assistant service: type the exact name of the assistant’s service as it is in Clockify. Then click Save changes at the top: “Settings saved” confirms it.',
      },
      {
        text: 'Supervision: list the start of the services a supervising therapist is booked for, such as ABA Supervision. They sit in on a client’s session, so the two aren’t shown as a double booking.',
      },
      {
        text: 'Cancelled and Other fees: list the start of each service name, separated by commas. “Cancellation fee” matches every service that starts with it.',
      },
      {
        text: 'Session Statuses: set the exact Completed status name (upcoming sessions with it show as Scheduled), the status prefixes that count as Cancelled (such as Cancellation, Free Emergency Cancellation, Therapist Cancellation or Holiday), and the prefixes that mean To Be Confirmed. Holiday status is what sessions get on a day the clinic is closed.',
      },
      {
        text: 'Session settings: for each setting, list the whole words in a service name that mean a session is there.',
        shot: { src: 'name-rules-settings.png', caption: 'Session settings: the words that say where a session is.' },
      },
      { text: 'Session type: which option in Clockify’s Session Type field means Recurring (called Standing in Clockify), One-time and Coverage. Change these only if the options are renamed in Clockify.' },
      { text: 'To go back to the app’s own rules, click Restore defaults, then Save changes.' },
    ],
    situations: [
      { when: 'You rename the assistant’s service in Clockify', shows: 'Change the name here too. Until then, sessions of the new name are treated as therapy sessions, and clients who need an assistant show “Needs a therapist assistant”.' },
      { when: 'A session’s status or service matches a Cancelled rule', shows: 'It counts as cancelled: Sick-day cover doesn’t list it, and the therapist is free at that time.' },
      { when: 'Supervision during another therapy, or two supervisors at once', shows: 'Still “Client already has a session then”: only supervision of the same therapy is expected.' },
      { when: 'A service matches no setting word', shows: 'It has no setting, so Where they work doesn’t warn about it.' },
      { when: 'You type only punctuation, or more than 20 names in a box', shows: 'The box goes back to the saved value. Nothing is saved.' },
      { when: 'Capitals or dashes differ (“In-home”, “in home”)', shows: 'They match: capitals and punctuation don’t matter.' },
    ],
  },
  {
    id: 'therapist-services',
    area: 'Staff',
    title: 'Keep a therapist’s services up to date',
    summary:
      'List the services a therapist offers, and from when until when. In home, in clinic and online are separate services, so this is also where you say how they work. Sessions never change the list: the app asks you instead.',
    who: 'Admins and owners (anyone who can edit staff)',
    needs: 'staff.edit',
    steps: [
      {
        text: 'Open the therapist’s profile (Staff, then their name) and click the Services tab. Under each service you can see how many sessions it has and when the last one was. Click its regular clients to see who they are.',
        shot: { src: 'service-regular-clients.png', caption: 'A service with three regular clients.' },
      },
      {
        text: 'Click Add a service and pick the ones they offer. Click the X to remove one that’s there by mistake.',
      },
      {
        text: 'Set a First day if they start a service later, and a Last day if they’re stopping. Leave a date empty for no limit. Don’t remove a service they’re stopping: with a last day, it stays on the list as Ended.',
        shot: { src: 'therapist-services-dates.png', caption: 'One service ending on December 23, and another starting on January 15.' },
      },
      {
        text: 'Click Save services. If sessions still to come would be left without a service they offer, they’re listed. Click Save anyway, or Go back to change the dates.',
        shot: { src: 'therapist-services-outside.png', caption: 'The sessions after the last day, before saving.' },
      },
      {
        text: 'If the service is ending and regular clients still have this therapist for it, they’re named next. Click Switch to hand them to someone else from the day after, or Later to do it from the Clients tab.',
        shot: { src: 'service-hand-over.png', caption: 'Three regular clients need someone else from January 9.' },
      },
      {
        text: 'When a session is booked for a service that isn’t on their list, a notification tells you. Click Add to their services if they offer it now, or Ignore, one-off if not. Coverage doesn’t ask: set the session’s type to Coverage if it was one.',
        shot: { src: 'therapist-services-notification.png', caption: 'A therapist booked for an in-home session who only offers clinic sessions.' },
      },
      {
        text: 'Booking follows the list: Service shows only what the therapist offers on the session’s date. Show all services lists the rest, for coverage. Booking one of those shows a warning, and you can still press Book anyway.',
        shot: { src: 'therapist-services-booking.png', caption: 'Booking after the last day: “The therapist offers this service until Dec 23, 2026”.' },
      },
    ],
    situations: [
      { when: 'You save anyway', shows: 'Only the services change. Booked sessions show under Upcoming appointment warnings, and recurring sessions show the warning too.' },
      { when: 'You ignore a notification and it happens again', shows: 'You’re told again, for the new session.' },
      { when: 'The session was under the wrong service', shows: 'Correct the session. The notification closes by itself after the next sync.' },
      { when: 'A therapist’s services were never entered', shows: 'Their sessions aren’t checked, and Missing information on their profile says Services offered.' },
    ],
  },
  {
    id: 'therapist-hours',
    area: 'Staff',
    title: 'Enter a therapist’s weekly hours',
    summary:
      'Enter when a therapist can work and where, including someone who works at more than one location. If sessions still to come would fall outside the new hours, the app lists them first. You can always save.',
    who: 'Admins and owners (anyone who can edit staff)',
    needs: 'staff.edit',
    steps: [
      {
        text: 'Open the therapist’s profile (Staff, then their name) and click the Availability tab. If the hours start later, click New schedule and give it a start date. If there are no hours yet, click Add hours.',
      },
      {
        text: 'Click Add location. Pick a location for hours that are only there, such as Mondays at one clinic and Thursdays at the other. Pick Any location when they can work the same hours at either one: don’t enter them twice.',
      },
      {
        text: 'Click a day, set the hours, and pick the other days with the same hours. Click Apply.',
        shot: { src: 'therapist-hours-day.png', caption: 'One set of hours for Monday to Thursday.' },
      },
      {
        text: 'With Any location, choose the one they would rather work at under Prefers, or leave No preference. Booking a session for them then fills in that location.',
        shot: { src: 'therapist-hours-prefers.png', caption: 'Works at any location, and prefers West Clinic.' },
      },
      {
        text: 'Click Save availability. If recurring, booked or draft sessions would fall outside the hours, they’re listed. Click Save anyway to keep the hours, or Go back to change them.',
        shot: { src: 'therapist-hours-outside.png', caption: 'The sessions outside the new hours, before saving.' },
      },
      {
        text: 'Go through them when you’re ready. Booked sessions are on the profile’s Overview, under Upcoming appointment warnings. Recurring sessions are on the Weekly recurring sessions page, under To check.',
        shot: { src: 'therapist-hours-warnings.png', caption: 'Booked sessions outside their hours, on Overview.' },
      },
    ],
    situations: [
      { when: 'You save anyway', shows: 'Only the hours change. Nothing is moved or cancelled, and each session shows “Outside their hours” until you change it or the hours.' },
      { when: 'A booked session is today or tomorrow', shows: 'The list says so at the top.' },
      { when: 'A session was already outside their hours', shows: 'It isn’t listed again. It still has its warning.' },
      { when: 'The hours start later and a recurring session won’t fit then', shows: 'It says from which date, such as “Outside their hours from Jan 5”.' },
      { when: 'You book them at the location they don’t prefer', shows: 'No warning: they can work at either.' },
      { when: 'The hours are at one location and the session is at another', shows: '“Works at … then” on the session. It’s listed before saving too.' },
      { when: 'You enter the same hours at two locations', shows: 'The app says they overlap. Use Any location instead.' },
    ],
  },
  {
    id: 'send-new-hours',
    area: 'Staff',
    title: 'Send new hours (therapists)',
    summary:
      'When your availability changes (a new term, school, a second job), send your new weekly hours from a date. They wait for the scheduling team and only count once approved.',
    who: 'Therapists (accounts linked to their name)',
    needs: 'time_off.request',
    prereqs: [
      { guide: 'notice-rule', text: 'The clinic’s notice days decide the earliest start date you can pick.' },
    ],
    steps: [
      {
        text: 'Open Time off in the menu (on the My time off tab if you see tabs) and find My hours. It shows the hours the team has set for you now. Click Send new hours.',
        shot: { src: 'my-hours.png', caption: 'My hours: your current hours, and the Send new hours button.' },
      },
      {
        text: 'Pick the start date. The earliest allowed date is shown under it: today plus the clinic’s notice days, or the day after your hours are locked until. Add an end date only if the hours are for a while (a term, exams), and a name if you like.',
        shot: { src: 'hours-dates.png', caption: 'Start date, optional end date and name, with the earliest start below.' },
      },
      {
        text: 'If the date is too soon, it turns red and says the earliest start. Pick a later date.',
        shot: { src: 'hours-too-soon.png', caption: 'A start date inside the notice period.' },
      },
      {
        text: 'Tick each day you can work and set the times and the location. Untick days you can’t work.',
        shot: { src: 'hours-weekly.png', caption: 'Weekly hours: Monday to Thursday, 5 to 8 pm.' },
      },
      {
        text: 'Add a short note for the team if it helps, check the hours a week, then click Send for approval.',
        shot: { src: 'hours-send.png', caption: 'The note, the weekly total and Send for approval.' },
      },
      {
        text: 'Your hours show under Sent as “Waiting for approval”. Withdraw them if you need to change something, then send again.',
        shot: { src: 'my-hours-sent.png', caption: 'New hours sent and waiting. The amber badge counts booked sessions that fall outside them.' },
      },
    ],
    situations: [
      { when: 'The start date is too soon', shows: 'The date turns red with “The earliest start is …”, and Send stays off. The server also refuses it.' },
      { when: 'Your hours are locked', shows: 'A “Locked until …” badge on My hours. New hours can only start the day after.' },
      { when: 'You already sent new hours that are waiting', shows: 'Send new hours is greyed out. Withdraw the waiting ones first.' },
      { when: 'The team approves them', shows: 'They show as “Approved” under Sent, and become your hours from the start date.' },
      { when: 'The team declines them', shows: 'They show as “Declined”. Your hours stay as they were; talk to the scheduling team.' },
    ],
  },
  {
    id: 'approve-new-hours',
    area: 'Staff',
    title: 'Approve new hours and lock hours',
    summary:
      'New hours from therapists wait on the Time off page (and on their profile’s Availability tab). Approving replaces their hours from the first day; you can also lock hours so they can’t be changed for a while.',
    who: 'Scheduling team, admins and owners',
    needs: 'time_off.approve',
    prereqs: [
      { guide: 'send-new-hours', text: 'A therapist has to send their new hours first: there is nothing to approve until they do.' },
    ],
    steps: [
      {
        text: 'Open Time off (the Team requests tab opens first if you see tabs). The New hours card lists what therapists sent, soonest first. Read the hours, the dates and the note, and check the badges: short notice, booked sessions outside the new hours, and any lock.',
        shot: { src: 'new-hours-card.png', caption: 'New hours waiting, with the booked sessions they would leave out.' },
      },
      {
        text: 'You can also decide from the therapist’s profile: the Availability tab shows the same request above their current schedule.',
        shot: { src: 'profile-waiting.png', caption: 'A staff profile’s Availability tab with new hours waiting.' },
      },
      { text: 'Click Approve to make them count, or Decline to keep the current hours. Then move the sessions that no longer fit (the badge counted them) on the calendar.' },
      {
        text: 'To lock hours: open the staff profile, Availability tab, pick the schedule and click Edit dates.',
        shot: { src: 'schedule-locked.png', caption: 'A locked schedule shows a lock on its chip.' },
      },
      {
        text: 'Set Locked until and click Save dates. Until then the therapist can’t send new hours that start inside this schedule.',
        shot: { src: 'lock-dialog.png', caption: 'Schedule dates with Locked until.' },
      },
    ],
    situations: [
      { when: 'New hours are waiting', shows: 'They don’t count for booking, checks or the calendars yet. The profile’s Availability tab shows them in an amber “Waiting for approval” card.' },
      { when: 'Booked sessions fall outside the new hours', shows: 'An amber “6 booked sessions outside the new hours” badge.' },
      { when: 'You approve hours with an end date inside current hours', shows: 'The current schedule is split: it stops the day before, and carries on the day after the new hours end.' },
      { when: 'You approve hours with no end date', shows: 'The current schedule ends the day before the new hours start. Later schedules inside the new dates are replaced.' },
      { when: 'A schedule is locked', shows: 'A lock icon on its chip on the Availability tab. Therapists can’t send new hours starting before the date; you can still change them.' },
    ],
  },
  {
    id: 'top-bar',
    area: 'Getting started',
    title: 'Use the bar at the top',
    summary:
      'On a computer, a bar sits across the top of the screen. It shows where you are, lets you jump to any page, switch between light and dark, check notifications and open your account menu.',
    who: 'Everyone',
    needs: 'everyone',
    steps: [
      {
        text: 'Look at the left of the bar to see where you are, such as VitalHIS > Staff or Calendar > Staff view. Click a parent name like Calendar or Settings to go back to it. VitalHIS opens the calendar.',
        shot: { src: 'top-bar.png', caption: 'The bar at the top on a computer: breadcrumb on the left, tools and account on the right.' },
      },
      {
        text: 'Click Search pages… (or press Ctrl+K, or ⌘+K on a Mac) to jump to any page you can open, switch theme or sign out. Next to it are the keyboard shortcuts button, the eye that hides dollar values (if you can see them), the light/dark button and the notification bell.',
      },
      {
        text: 'Click your name on the far right to open your account menu, where you can change your name, open My notification settings, switch between light and dark theme, hide amounts or sign out.',
        shot: { src: 'top-bar-account.png', caption: 'The account menu, with Change name, My notification settings, theme, Hide amounts and Sign out.' },
      },
      {
        text: 'To change how your name appears to everyone else, click Change name in the account menu, type it and click Save. Your email and your role stay the same.',
        shot: { src: 'own-name.png', caption: 'Changing your own name.' },
      },
    ],
    situations: [
      { when: 'On a phone', shows: 'The top bar shows Ask VitalHIS and the notification bell. The menu is the bar at the bottom. Your account, with Change name and Sign out, is under More.' },
      { when: 'You change your name and have a staff profile', shows: 'Only your account’s name changes. The name on the staff profile and in Clockify stays as it was.' },
      { when: 'You open a client or staff profile', shows: 'Prev and Next buttons appear beside Search pages…. They open the next person on the same tab.' },
      { when: 'In a narrow computer window', shows: 'Search pages… shrinks to a magnifying glass icon and your name hides beside your initials so nothing overflows.' },
      { when: 'You type a client’s or therapist’s name in Search pages…', shows: 'It only finds pages, not clients or staff. Use the search box on Clients or Staff to find a person.' },
    ],
  },
  {
    id: 'menu',
    area: 'Getting started',
    title: 'Find your way around the menu',
    summary:
      'VitalHIS opens on the calendar. The menu is on the left on a computer and at the bottom on a phone, and holds only the pages you have access to.',
    who: 'Everyone',
    needs: 'everyone',
    steps: [
      {
        text: 'Sign in. The calendar opens. On a computer the menu is on the left: each button has its name under the icon, and the page you’re on is blue.',
        shot: { src: 'menu-computer.png', caption: 'The menu on a computer, for someone who can open everything.' },
      },
      {
        text: 'Calendar, Chat, Clients and Notes open right away. The others are groups: click one, then pick the page. Sessions has Appointments, Weekly recurring sessions, Programs & events, and Cancellations. Planning has Slot Finder, Sick-day cover and Schedule Proposals. Team has Staff and Time off. Billing has Invoices and Amounts check. Clinic has Services and Locations. Guides has Scheduling procedures and the Knowledge center.',
        shot: { src: 'menu-group.png', caption: 'Sessions, open beside the menu.' },
      },
      {
        text: 'A blue number means something is waiting: chats with new messages on Chat, and requests to answer on Team (under Time off).',
      },
      {
        text: 'On a phone, the bar at the bottom has the pages your work needs most. Tap More for all the others, Settings and your account.',
        shot: { src: 'phone-bar.png', caption: 'A therapist’s bar on a phone: Calendar, Time off, Appointments, Chat and More.' },
      },
    ],
    situations: [
      { when: 'You have only one page of a group', shows: 'That page itself, without the group. A therapist sees Time off, not Team.' },
      { when: 'A page in a guide isn’t in your menu', shows: 'You don’t have access to it. An owner or admin sets that under Settings → Organization → Roles & access.' },
      { when: 'Your access changes', shows: 'The menu and the phone’s bar change with it the next time the app loads.' },
      { when: 'You don’t have the calendar', shows: 'The app opens on the first page in your menu.' },
      { when: 'You know the page’s name', shows: 'On a computer, press Ctrl+K (⌘+K on a Mac), type it and press Enter.' },
      { when: 'The window is very short', shows: 'The menu scrolls. Nothing is left out.' },
    ],
  },
  {
    id: 'my-notifications',
    area: 'Getting started',
    title: 'Hear about changes to your schedule and time off',
    summary:
      'VitalHIS tells therapists when their own sessions, time off or weekly hours change: in the bell at the top, on the Notifications page and as an alert on their phone. Each person chooses what they hear about.',
    who: 'Therapists, and anyone else whose account is linked to a staff member. Everyone can choose whether Team chat alerts their phone.',
    needs: 'everyone',
    steps: [
      {
        text: 'A red number on the bell means something changed. Click the bell to see what is new. The X marks one as read.',
        shot: { src: 'my-notifications-bell.png', caption: 'The bell, with what changed.' },
      },
      {
        text: 'Click one, or View all, to open Notifications. A changed session also says what it was before. Click a session to open that day on your calendar.',
        shot: { src: 'my-notifications.png', caption: 'A session taken off the schedule, one moved, three new ones, and time off approved.' },
      },
      {
        text: 'To choose what you hear about, open the account menu (your name at the top right; on a phone, under More) and click My notification settings. In VitalHIS is the bell and the Notifications page. On my phone also sends an alert. Each switch saves right away.',
        shot: { src: 'my-notification-settings.png', caption: 'My notification settings: here, changes to weekly hours don’t alert the phone.' },
      },
      {
        text: 'Under Alerts on this device, click Turn on on this device, then Allow. Do this once on each phone or computer you want alerts on.',
      },
      {
        text: 'Under Quiet hours, set when your phone should stay quiet. It starts as 9:00 PM to 7:00 AM. Alerts about your sessions, time off and hours arrive when quiet hours end.',
      },
    ],
    situations: [
      { when: 'Several sessions change together', shows: 'One notification that lists them all, a minute or so after the last change.' },
      { when: 'A change is undone straight away', shows: 'Nothing: your schedule is as it was.' },
      { when: 'A session is changed in Clockify', shows: 'The notification comes after the next sync.' },
      { when: 'A session goes to another therapist', shows: 'You see it under Session cancelled, “no longer on your schedule”. The other therapist sees a new session.' },
      { when: 'Your sessions are marked as your time off', shows: 'No notification for each one. You hear that the time off was approved.' },
      { when: 'You make the change yourself', shows: 'Nothing: you already know.' },
      { when: 'An alert arrives on your phone', shows: '“Your schedule changed”, “News about your time off” or “News about your weekly hours”. It never says who, when or where. Tap it to see.' },
      { when: 'A Team chat message comes in during quiet hours', shows: 'It still alerts you. Turn off New messages in My notification settings, or mute the chat.' },
      { when: 'The page says your account isn’t linked to a staff member', shows: 'Only the Team chat choice. An owner or admin can link your account on the staff profile’s Access tab.' },
    ],
  },
  {
    id: 'ask-vitalhis',
    area: 'Getting started',
    title: 'Ask VitalHIS a question',
    summary:
      'Type a question in your own words and get an answer from the app: clients and what’s missing on their profile, staff, sessions, recurring sessions, time off, locations, who is free, how to do something, or what to update when something happens. It reads the pages your role can open and nothing else, and it can’t change anything.',
    who: 'Everyone, once an owner or admin turns it on',
    needs: 'ai_chat.use',
    steps: [
      {
        text: 'Owners and admins: open Settings in the menu, choose Configuration, then Ask VitalHIS, and turn on Let staff ask questions. Do this only once the clinic has a signed health-privacy agreement with the AI provider named there.',
        shot: { src: 'ask-setting.png', caption: 'The Ask VitalHIS switch in Settings.' },
      },
      {
        text: 'Click Ask near the bottom of the menu (on a phone, the question mark at the top). You can also open VitalHIS AI at the top of Team chat; both share the same conversation. Pick an example or type your own question and press Enter.',
        shot: { src: 'ask-open.png', caption: 'The panel, with example questions.' },
      },
      {
        text: 'Read the answer, then click the link under it to check the page it came from. AI can be wrong, so check before you act on it.',
        shot: { src: 'ask-answer.png', caption: 'An answer, with a link to the page it used.' },
      },
      {
        text: 'To ask about one exact appointment, client or staff member, click Share (the paperclip) beside the question box, pick it, then choose a question or type your own. You can share up to 10 with a question.',
        shot: { src: 'chat-ai-share.png', caption: 'A shared appointment, with questions to start from.' },
      },
      {
        text: 'To find gaps, share a client or staff member and ask “Is any information missing?”, or ask “Which clients have missing information?” to check everyone at once. Click the link under the answer to open the profile and fill it in.',
        shot: { src: 'ask-missing.png', caption: 'What’s missing for a client, with a link to the profile.' },
      },
      { text: 'Ask a follow-up, such as “Who could cover that morning?”. It remembers the conversation until you sign out or reload the page.' },
    ],
    situations: [
      { when: 'You ask about dollar values without access to them', shows: 'It says your access doesn’t include them.' },
      { when: 'You say what happened and ask what to do, such as “a therapist called in sick”', shows: 'The steps from Scheduling procedures, with a link to that situation.' },
      { when: 'You ask for someone’s availability', shows: 'The hours they can work each day and where, now and in later schedules, with a link to their profile.' },
      { when: 'You’re a therapist', shows: 'It answers about your own sessions, working hours and time off only.' },
      { when: 'You share something and press Enter without a question', shows: 'It says what you shared and asks what you’d like to know.' },
      { when: 'What you shared was changed or deleted since', shows: 'The next answer uses it as it is now.' },
      { when: 'You ask about a client’s services, parents, goals, availability or notes', shows: 'What’s on their profile, if your role can open it, with a link to it.' },
      { when: 'You ask about a page your role can’t open', shows: 'It says your access doesn’t include it.' },
      { when: 'You ask what someone wrote in Team chat', shows: 'It can’t read Team chat. To ask about one message, choose Ask VitalHIS AI in that message’s menu.' },
      { when: 'You ask it to book, change or cancel something', shows: 'It says it can’t, and where in the app to do it.' },
      { when: 'You ask about a week that isn’t booked yet', shows: 'The booked sessions, and the draft week and recurring sessions if you plan schedules.' },
      { when: 'The app doesn’t have the answer, such as when a family called', shows: 'It says so.' },
      { when: 'You’ve asked all your questions for the day', shows: '“You’ve asked all your questions for today.” You can ask again tomorrow.' },
      { when: 'Ask VitalHIS isn’t in the menu', shows: 'It’s turned off, not set up yet, or your role can’t use it.' },
    ],
  },
  {
    id: 'scheduling-procedures',
    area: 'Getting started',
    title: 'Know what to update in each situation',
    summary:
      'Scheduling procedures is a tree of everything that can happen: a therapist is away, a family cancels, a client starts. Pick what happened, follow the branch, and it says what to update on the therapist’s profile, the client’s profile and the schedule, in order.',
    who: 'The admin team (Scheduling procedures on Roles & access)',
    needs: 'procedures.read',
    steps: [
      {
        text: 'Open Scheduling procedures under Guides in the menu and click what happened. Below the tree are the rules for every situation, what each warning means, and a weekly check.',
        shot: { src: 'procedures-tree.png', caption: 'The tree of situations.' },
      },
      {
        text: 'Do the steps in the first box, then answer the question and follow that branch. Each box has the steps for the therapist’s profile, the client’s profile and the schedule.',
        shot: { src: 'procedures-situation.png', caption: 'A situation: do the first box, then follow a branch.' },
      },
      { text: 'If a branch ends with Next, click it to carry on with what comes after. The links under See the screens open the guides with screenshots.' },
    ],
    situations: [
      { when: 'A box says No change', shows: 'Leave that profile or the schedule as it is.' },
      { when: 'A box has a line starting The app', shows: 'What happens by itself, so you don’t need to do it.' },
      { when: 'A session has a warning', shows: 'Find it under A warning shows on a session. The link beside it opens the situation that fixes it.' },
      { when: 'You want to send a situation to someone', shows: 'Copy the address from the browser. It opens that situation for anyone who is signed in.' },
      { when: 'The app changes', shows: 'The procedures are updated with it, so use the page rather than a printed copy.' },
    ],
  },
  {
    id: 'team-chat',
    area: 'Getting started',
    title: 'Use Team chat',
    summary:
      'Message anyone in the clinic one to one or in a group, reply, react, mention people, and share an appointment, client or staff member right in the conversation.',
    who: 'Everyone',
    needs: 'chat.use',
    steps: [
      {
        text: 'Open Chat in the menu. Your chats are on the left, with a search box at the top and a bell button to turn phone alerts on or off. On a phone, tapping a chat fills the screen; use the back arrow at the top left to return to the list.',
        shot: { src: 'chat-list.png', caption: 'The list of chats, with VitalHIS AI pinned at the top.' },
      },
      {
        text: 'To ask about the schedule, click VitalHIS AI at the top of the list. It looks things up in VitalHIS and answers from what you can already see. Only you see that chat, and it’s cleared when you sign out. If it isn’t there, it’s turned off or your role can’t use it.',
        shot: { src: 'chat-ai.png', caption: 'VitalHIS AI, with questions to start from.' },
      },
      {
        text: 'Click New chat to start a one-to-one chat with someone, or choose New group, enter a group name and pick the people to add.',
      },
      {
        text: 'Type your message at the bottom and press Enter to send, or Shift+Enter for a new line. Type @ followed by a name to mention someone in the chat.',
        shot: { src: 'chat-conversation.png', caption: 'A group talking about a shared appointment.' },
      },
      {
        text: 'To send a message later, write it, then click the clock beside Send. On a phone, press and hold Send and tap Schedule message. Pick the date and time and click Schedule.',
        shot: { src: 'chat-schedule.png', caption: 'Picking when to send a message.' },
      },
      {
        text: 'A line at the end of the chat says what you scheduled there. Click it to see each message and when it goes. The menu beside one copies its text or deletes it.',
        shot: { src: 'chat-scheduled.png', caption: 'A message waiting to be sent.' },
      },
      {
        text: 'Click Share next to the message box (a paperclip on a phone) to add an appointment (pick a date first), a client or a staff member.',
        shot: { src: 'chat-share.png', caption: 'Picking the exact appointment to share.' },
      },
      {
        text: 'It’s added to your message as a card. If someone in the chat can’t open it, a note says who before you send. Click a card in a conversation to open what was shared.',
        shot: { src: 'chat-cant-open.png', caption: 'A card ready to send, and who can’t open it.' },
      },
      {
        text: 'Open the menu beside a message to react, reply, forward it, copy it, ask VitalHIS AI about it or see who has read it. On a phone, press and hold the message, or swipe it to the right to reply. You can edit your own message for 15 minutes and delete it for everyone for 60 minutes.',
        shot: { src: 'chat-menu.png', caption: 'The menu on a message.' },
      },
      {
        text: 'For any other reaction, click + beside the emoji in the menu and search by name, for example “party”. On a computer, the smiley beside the message box adds one to your message.',
        shot: { src: 'chat-emoji.png', caption: 'Every emoji, with search.' },
      },
      {
        text: 'To pass a message on, choose Forward and pick one or more chats or people. It’s marked Forwarded and doesn’t say who wrote it. A card goes along only if you can open it.',
        shot: { src: 'chat-forward.png', caption: 'Forwarding a message to two chats.' },
      },
      {
        text: 'To ask VitalHIS AI about one exact appointment, client or staff member, click Share (the paperclip) in its chat and pick it, as in any other chat. What you share goes to the AI service with your question.',
        shot: { src: 'chat-ai-share.png', caption: 'An appointment shared with VitalHIS AI.' },
      },
      {
        text: 'To ask about a message, choose Ask VitalHIS AI in its menu, then pick a question or type your own. The message goes to the AI service with your question.',
      },
      {
        text: 'Use the buttons at the top of a conversation to search inside that chat or open info to see who is in it, mute it, leave a group, or (for group admins) rename the group, add or remove people, and make someone else an admin.',
      },
      {
        text: 'On any appointment, client or staff pane, on the Overview tab of a client’s profile and on the Conversations tab of a staff profile, look at Conversations to share that record in a chat or jump to the chats you are in where it was shared.',
        shot: { src: 'chat-conversations.png', caption: 'Conversations in the appointment details.' },
      },
    ],
    situations: [
      { when: 'A shared record shows no access', shows: 'The card says "You don’t have access to this" with no name, because your role cannot open that record.' },
      { when: 'You were added to a group late', shows: 'You see messages from when you were added, not earlier ones.' },
      { when: 'A message can’t be edited any more', shows: 'Edit is no longer in the message menu after 15 minutes. Delete for everyone stays available for 60 minutes.' },
      { when: 'You scheduled a message', shows: 'Only you see it until it’s sent. It goes by itself within a few seconds of the time you picked, even if you’re signed out.' },
      { when: 'You left the group, or your account was turned off, before a scheduled message was due', shows: 'It isn’t sent.' },
      { when: 'You muted a group', shows: 'No phone alerts and no unread badge for new messages unless someone @mentions you.' },
      { when: 'No alerts on an iPhone', shows: 'Nothing arrives until you add VitalHIS to the home screen (in Safari, tap Share and Add to Home Screen), open it from there, and tap the bell in Team chat.' },
      { when: 'You press Sign out', shows: 'Alerts stop on that device. After an automatic sign-out they keep coming, so you still hear about new messages.' },
      { when: 'The appointment was moved or cancelled after sharing', shows: 'The card shows it as it is now, including its new time, therapist, or cancelled status.' },
    ],
  },
  {
    id: 'phone',
    area: 'Getting started',
    title: 'Use VitalHIS on your phone',
    summary:
      'Every page works on a phone, with the same information and the same buttons as on a computer. Wide tables turn into cards, and the calendar shows one day at a time.',
    who: 'Everyone',
    needs: 'everyone',
    steps: [
      {
        text: 'Open VitalHIS in your phone’s browser and sign in as usual. It opens on the calendar. The bar at the bottom has the pages you use most; tap More for the rest, and for your account and Sign out.',
        shot: { src: 'phone-menu.png', caption: 'More on a phone, with the bar’s other pages.' },
      },
      {
        text: 'The first time you use VitalHIS on a device, it asks if you want alerts: new Team chat messages and, for therapists, changes to your own schedule and time off. Tap Turn on, then Allow when your phone or browser asks. On an iPhone, first add VitalHIS to the home screen (in Safari, tap Share and Add to Home Screen) and open it from there.',
        shot: { src: 'alerts-ask.png', caption: 'The question about alerts, asked once on each device.' },
      },
      {
        text: 'Tables show a card for each row. Tap a card to open it. Search and Filter stay on screen; tap More for sorting, grouping, columns, saved views and Export.',
        shot: { src: 'phone-clients.png', caption: 'Clients as cards, with More open.' },
      },
      {
        text: 'On the calendar, tap a day in the strip to see that day. A dot means the day has sessions. In Staff view, tap + under a person to book them. Filter opens from the bottom of the screen, Options holds Advanced, Views and the other switches, and Key explains the colours.',
        shot: { src: 'phone-calendar.png', caption: 'Staff view for one day.' },
      },
      {
        text: 'A client or staff profile starts with the name, status and the tabs. Tap Details for what a computer shows in the top card: parents, last day and services for a client; experience, locations, gender and Edit details for staff. Swipe the row of tabs sideways to reach the rest.',
        shot: { src: 'phone-details.png', caption: 'A client’s Details tab on a phone.' },
      },
    ],
    situations: [
      { when: 'In Month view', shows: 'Dots for that day’s sessions. Tap a day to open it.' },
      { when: 'In the Schedule’s Day view', shows: 'One column per therapist. Swipe sideways inside the calendar to see the others.' },
      { when: 'On Roles & access', shows: 'A table you swipe sideways. The permission names stay in place.' },
      { when: 'You tapped Not now and want alerts after all', shows: 'It doesn’t ask again on that device. Open the account menu, choose My notification settings and turn them on there.' },
      { when: 'It doesn’t ask about alerts', shows: 'They’re already on, you’ve been asked on this device before, notifications are blocked in its settings, or on an iPhone VitalHIS is open in Safari instead of from the home screen.' },
      { when: 'You turn the phone sideways', shows: 'Most phones are then wide enough for the computer layout.' },
    ],
  },
];
