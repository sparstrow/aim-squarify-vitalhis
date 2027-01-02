import type { AvailabilityConflict } from './staff-profile.ts';
import type { DraftWarning, StandingWarning } from './schedule.ts';

/**
 * Scheduling procedures (/procedures): for each situation, what to update on the therapist's
 * profile, the client's profile and the schedule. Keep it up to date in the same change as the
 * feature (docs/procedures). Plain text only, no real names.
 *
 * In the text, **bold** is something named in the app (a button, tab, field, status): it must be
 * spelled as the app spells it, which apps/api/test/procedures.test.ts checks. _Underscores_ only
 * stress a word.
 */
export interface ProcedureSteps {
  /** What to do on each record, in order. Left out = nothing to change there. */
  therapist?: string[];
  client?: string[];
  schedule?: string[];
}

export interface ProcedureBranch extends ProcedureSteps {
  /** The answer to the question. */
  when: string;
  /** What the away therapist's session says on the calendar afterwards. */
  tile?: { text: string; tone: 'waiting' | 'settled' | 'closed' };
  /** What the app does by itself. */
  app?: string;
  /** The procedure to follow next. */
  next?: string;
}

export interface Procedure {
  /** In the URL (?situation=…): short, lowercase, no names. */
  id: string;
  /** In the tree. */
  label: string;
  title: string;
  who: string;
  /** Knowledge center guides that show the screens. */
  guides: string[];
  /** What to do whatever the answer is. */
  first?: ProcedureSteps & { title: string };
  question: string;
  branches: ProcedureBranch[];
}

export interface ProcedureGroup {
  name: string;
  procedures: Procedure[];
}

export const PROCEDURE_GROUPS: ProcedureGroup[] = [
  {
    name: 'Therapist is away',
    procedures: [
      {
        id: 'time-off',
        label: 'Asks for time off',
        title: 'A therapist asks for time off',
        who: 'Scheduling team, admins and owners. Therapists can also send the request themselves from Time off.',
        guides: ['time-off-requests', 'time-off-owner-approval', 'therapist-time-off'],
        first: {
          title: 'First, enter the request (skip this if it’s already waiting under Time off)',
          therapist: [
            'Open **Staff**, the therapist, then the **Time off** tab. Click **Add time off**.',
            'Pick the type and days. For a few hours, turn on **Part of the day**.',
            'In **Asked on**, enter the day they really asked. Leave **Owner’s approval** on **Waiting for approval**.',
            'Never put health details in the note.',
          ],
          schedule: [
            'The days show in amber as **Time off requested**. Check with the team before booking on them.',
          ],
        },
        question: 'What does the owner say?',
        branches: [
          {
            when: 'Yes',
            therapist: [
              'Click **Approve** on the request.',
            ],
            schedule: [
              'A pop-up lists the sessions booked then. Leave them ticked and click **Approve and mark** (the button says how many).',
              'Untick one only if it’s going ahead anyway.',
            ],
            tile: { text: 'Needs a decision', tone: 'waiting' },
            app: 'The sessions stay on the calendar as Therapist time off (sick leave: Therapist Cancellation) and aren’t billed. Sessions made later for those days are marked too. The therapist gets a notification that it was approved.',
            next: 'decide',
          },
          {
            when: 'No',
            therapist: [
              'Click **Decline**. It’s kept under **Past and declined**.',
            ],
            app: 'The days leave the calendar. The therapist gets a notification.',
          },
          {
            when: 'No answer yet',
            therapist: [
              'Leave it waiting. It counts in the number on **Team** in the menu.',
            ],
          },
        ],
      },
      {
        id: 'sick',
        label: 'Calls in sick',
        title: 'A therapist calls in sick',
        who: 'Scheduling team, admins and owners',
        guides: ['sick-day-cover', 'therapist-time-off'],
        first: {
          title: 'First, record the sick day',
          therapist: [
            'On their **Time off** tab, click **Add time off** and pick **Sick leave** and the day. For part of the day, enter the hours.',
            'Set it to **Already approved**. Only approved time off marks the sessions.',
          ],
          schedule: [
            'Keep the listed sessions ticked so they’re marked **Therapist Cancellation**. You don’t set the status by hand.',
            'Open **Sick-day cover** under **Planning** in the menu and pick the therapist and the day.',
          ],
        },
        question: 'Who can take each session?',
        branches: [
          {
            when: 'They only cancel one session',
            therapist: [
              'Not away otherwise? No time off is needed. They stay free for other sessions then.',
            ],
            schedule: [
              'Set that session’s **Status** to **Therapist Cancellation** and save.',
              'Click **Decide** in the session’s details.',
            ],
            tile: { text: 'Needs a decision', tone: 'waiting' },
            app: 'The same choices as time off: cover, another day, the family doesn’t want cover, or the clinic cancelled it.',
            next: 'decide',
          },
          {
            when: 'Someone is free',
            schedule: [
              'Pick from **Can take it**. The best match is first.',
              'Ask that therapist (you can share the session with them in **Team chat**), then the family. Click **Decide** on the session and book the cover.',
            ],
            next: 'decide',
          },
          {
            when: 'Nobody is free',
            client: [
              'For a dyad, both clients need **Can be in a dyad** set to **Yes** on their **Preferences** tab.',
            ],
            schedule: [
              'Look at **Or somewhere else that day**: the same therapy at the clinic instead of at home, or the other way round. Ask the family, tell them if the price is different, then click **Decide** and pick it under **Service that day**.',
              'Look at **Dyad options**, then **Almost fits**.',
              'Still nobody: offer the family another day. If that doesn’t work either, record that the clinic cancelled it.',
            ],
            next: 'decide',
          },
          {
            when: 'The client keeps their therapist (Only them)',
            schedule: [
              '**Can take it** lists only the therapists kept for that service.',
              'If none can come, ask the family if someone else may, this once. Those who are free are under **Almost fits**, with “Client keeps their therapist”. If they agree, click **Decide** and book the cover.',
              'If they don’t, move the session, or record that the family doesn’t want cover or the clinic cancelled it.',
            ],
            next: 'decide',
          },
        ],
      },
      {
        id: 'decide',
        label: 'Decide each session',
        title: 'Decide what happens to each session while they’re away',
        who: 'Anyone who can edit and book appointments. Do this for every amber dashed tile: the therapist is on time off, or cancelled the session.',
        guides: ['therapist-time-off'],
        first: {
          title: 'First, ask the family',
          client: [
            'Check **Preferences** for “Give notice before a change”, and the service for **Only them**.',
          ],
          schedule: [
            'Ask the family what they want.',
            'Click the amber tile on the calendar, then **Decide**.',
          ],
        },
        question: 'What was decided?',
        branches: [
          {
            when: 'Someone else, same time',
            schedule: [
              'Choose **Another therapist covers it**.',
              'Pick someone under **Free then**, or click the button beside the list (**See who is available**) to see everyone and what is in the way. Then click **Book cover**.',
            ],
            tile: { text: 'Covered by Priya', tone: 'settled' },
            app: 'A new session is booked for Priya with the type Coverage, covering for the therapist who is away.',
          },
          {
            when: 'Someone else, another time',
            schedule: [
              'Choose **Another therapist covers it** and pick who.',
              'Change the day or start to suit the therapist and the family. Click **Book cover**.',
            ],
            tile: { text: 'Covered by Priya, Thu, 2:00 PM', tone: 'settled' },
            app: 'The new session’s type is Coverage.',
          },
          {
            when: 'Wait for their own therapist',
            schedule: [
              'Choose **Move it to another day** and pick a time when their therapist is back.',
              'Click **Move session**.',
            ],
            tile: { text: 'Moved to Fri, 3:00 PM', tone: 'settled' },
            app: 'The new session’s type is One-time, so it isn’t repeated the next week.',
          },
          {
            when: 'The family doesn’t want cover',
            schedule: [
              'Choose **The family doesn’t want cover** and save.',
            ],
            tile: { text: 'Family declined cover', tone: 'closed' },
            app: 'Nothing is booked and there’s no fee.',
          },
          {
            when: 'The clinic has to cancel',
            schedule: [
              'Tell the family. Choose **The clinic cancelled it** and click **Save**.',
              'Add a note to the session saying why. No health details about the therapist.',
            ],
            tile: { text: 'Cancelled by the clinic', tone: 'closed' },
            app: 'Nothing is booked and there’s no fee.',
          },
        ],
      },
      {
        id: 'cover-changes',
        label: 'Cover or time off changes',
        title: 'The cover or the time off changes afterwards',
        who: 'Scheduling team, admins and owners. The away therapist’s tile follows the covering session by itself.',
        guides: ['therapist-time-off'],
        question: 'What changed?',
        branches: [
          {
            when: 'The covering therapist can’t come',
            therapist: [
              'Sick or away? Add their time off too. Without it, they show as free then.',
            ],
            schedule: [
              'No time off entered: set the covering session’s status to **Therapist Cancellation**.',
              'Then click **Find cover again** on that session, or **Decide** on the amber tile.',
            ],
            tile: { text: 'Cover fell through, needs a decision', tone: 'waiting' },
            app: 'Whoever cancelled is still offered, last in the list, unless they have time off. If their session was marked as time off, that one asks for the decision.',
            next: 'decide',
          },
          {
            when: 'The family cancels the cover',
            schedule: [
              'Set the family’s cancellation status on the _covering_ session.',
            ],
            tile: { text: 'Family cancelled the cover', tone: 'closed' },
            app: 'Your usual cancellation rules apply to the covering session.',
            next: 'cancel',
          },
          {
            when: 'The cover moves, or someone else takes it',
            schedule: [
              'Edit the _covering_ session: its day, time or therapist.',
            ],
            app: 'The away therapist’s tile shows the new time or name.',
          },
          {
            when: 'The therapist is back early',
            therapist: [
              'On their **Time off** tab, shorten or remove the time off.',
            ],
            schedule: [
              'A pop-up offers to put the marked sessions back to normal. Tick the ones that are going ahead.',
              'If you put back one that someone is covering, cancel the covering session yourself.',
            ],
            app: 'Billing goes back to what it was.',
          },
        ],
      },
    ],
  },
  {
    name: 'Therapist changes',
    procedures: [
      {
        id: 'new-therapist',
        label: 'New therapist starts',
        title: 'A new therapist starts',
        who: 'Admins and owners. They appear on Staff once a time entry of theirs has synced from Clockify.',
        guides: ['staff-missing-info', 'therapist-services', 'therapist-hours', 'staff-email-invite'],
        first: {
          title: 'First, fill in the profile',
          therapist: [
            '**Edit details**: full name, job title and the day they joined.',
            '**Services**: add each service they offer. In clinic, in home and online are separate. Set a **First day** if one starts later.',
            '**Availability**: their weekly hours and locations.',
            '**Overview**: click each item under **Missing information**, such as weekly hours goal.',
            '**Access**: save their email and invite them.',
          ],
        },
        question: 'Do they have clients yet?',
        branches: [
          {
            when: 'Taking over from another therapist',
            therapist: [
              'Open the _old_ therapist’s **Clients** tab, tick the clients and click **Switch**.',
            ],
            schedule: [
              'Choose to give the planned sessions to the new therapist.',
            ],
            next: 'leaving',
          },
          {
            when: 'Getting new clients',
            client: [
              '**Goals and Services**, **Services and goals**: click the pencil on the service and add them as its therapist.',
            ],
            schedule: [
              'Add the client’s recurring sessions with them.',
            ],
            next: 'new-session',
          },
          {
            when: 'Not yet',
            app: 'Slot Finder and Sick-day cover suggest them as soon as their services and hours are in.',
          },
        ],
      },
      {
        id: 'hours',
        label: 'Hours change',
        title: 'A therapist’s hours change',
        who: 'Admins and owners enter hours. The scheduling team can approve hours a therapist sent.',
        guides: ['therapist-hours', 'approve-new-hours', 'slot-finder'],
        first: {
          title: 'First, update the hours, one way or the other',
          therapist: [
            'They sent new hours: open **Time off**, then the **New hours** card. Check the dates and click **Approve**.',
            'You’re entering them: open their **Availability** tab. If they start later, click **New schedule** and give it a start date. Click **Save availability**.',
            'Someone who works at either site: use **Any location** and set **Prefers**.',
          ],
        },
        question: 'Do planned sessions still fit?',
        branches: [
          {
            when: 'All fit',
            app: 'New bookings follow the new hours.',
          },
          {
            when: 'Move them to a new time',
            client: [
              'Check the new time against the times on their **Availability** tab.',
            ],
            schedule: [
              'Agree the new time with the family.',
              'Open the first session that doesn’t fit, edit it, and choose **This and following events**.',
            ],
            app: 'The recurring session changes too, so the coming weeks follow.',
            next: 'regular',
          },
          {
            when: 'Give them to someone else',
            client: [
              'Add the new therapist to the service under **Goals and Services**.',
            ],
            schedule: [
              'Find someone in **Slot Finder**.',
              'Change the therapist and choose **This and following events**.',
            ],
            next: 'regular',
          },
          {
            when: 'Keep them as exceptions',
            therapist: [
              'Click **Save anyway**.',
            ],
            schedule: [
              'Leave the sessions as they are. They keep the warning “Outside their hours”.',
            ],
          },
        ],
      },
      {
        id: 'services',
        label: 'Services change',
        title: 'The services a therapist offers change',
        who: 'Admins and owners',
        guides: ['therapist-services'],
        question: 'What changed?',
        branches: [
          {
            when: 'They start a service',
            therapist: [
              '**Services** tab: **Add a service**, set the **First day**, then **Save services**.',
            ],
            app: 'From that day they’re offered for it when booking.',
          },
          {
            when: 'They stop a service',
            therapist: [
              '**Services** tab: set the **Last day**. Don’t remove the service. Click **Save services**.',
              'If sessions are listed, click **Save anyway**, or **Go back** to change the date.',
            ],
            client: [
              'Click **Switch** when their regular clients are named, and pick who takes over.',
            ],
            schedule: [
              'Booked sessions stay and are flagged. Change the therapist on each.',
            ],
            next: 'leaving',
          },
          {
            when: 'The app says they were booked for a service not on their list',
            therapist: [
              'They offer it now: click **Add to their services**.',
              'It was a one-off: click **Ignore, one-off**.',
            ],
            schedule: [
              'They were standing in: set the session’s type to **Coverage** instead.',
              'It was the wrong service: correct the session.',
            ],
          },
        ],
      },
      {
        id: 'leaving',
        label: 'Leaving or full',
        title: 'A therapist is leaving, or can’t take new clients',
        who: 'Admins and owners enter the last day. The scheduling team can switch clients.',
        guides: ['staff-last-day', 'switch-clients'],
        question: 'Are they leaving?',
        branches: [
          {
            when: 'No, just full',
            therapist: [
              '**Edit details**: set **Booking** to **No new clients**.',
            ],
            app: 'They keep their current clients.',
          },
          {
            when: 'Yes, on a date',
            therapist: [
              '**Edit details**: enter the **Last day** and save.',
              'Click **Switch clients** in the pop-up. **Regular clients** all need someone new. **Coverage only** clients don’t.',
              'Pick who takes over, for all of them or one by one.',
              'If they lead a weekly group, open it under **Programs & events** and click **Change group** to pick a new lead.',
            ],
            client: [
              'Each client’s **Goals and Services** then shows both therapists with their dates.',
              'A red issue on **Overview** means nobody has taken over yet. Click **Choose who takes over**.',
            ],
            schedule: [
              'Choose **Give them to the new therapist**: recurring and draft sessions move.',
              'Booked sessions stay and are flagged. Change the therapist on each from the calendar.',
            ],
            app: 'Booking changes to No new clients. The day after the last day they’re set to inactive and their app login is turned off.',
          },
          {
            when: 'They already left',
            therapist: [
              'Enter the past date as the **Last day**. They become inactive as soon as you save.',
              'Open their **Clients** tab and switch everyone who is left.',
              'If they led a weekly group, open it under **Programs & events** and pick a new lead.',
            ],
            client: [
              'On **Clients**, filter **Missing info** by **Replacement therapist** to find anyone missed.',
            ],
            schedule: [
              'Give every session still booked with them to someone else, or cancel it.',
            ],
          },
          {
            when: 'They’re staying after all',
            therapist: [
              'Clear or change the **Last day**.',
              'If they’re already inactive, set them back to active, then set **Booking** again.',
            ],
            client: [
              'Switch back any clients you already moved.',
            ],
          },
        ],
      },
    ],
  },
  {
    name: 'Family changes',
    procedures: [
      {
        id: 'cancel',
        label: 'Cancels or moves one session',
        title: 'A family cancels or moves one session',
        who: 'Anyone who can edit appointments',
        guides: ['session-status', 'cancellation-policy', 'cancellations', 'edit-made-sessions', 'move-sessions'],
        first: {
          title: 'First, open the session',
          schedule: [
            'Open the session from **Calendar** or **Appointments** and click **Edit**.',
          ],
        },
        question: 'What do they need?',
        branches: [
          {
            when: 'Cancel with enough notice',
            schedule: [
              'Set **Status** to **Cancellation - More than 24hr Notice**.',
              'If asked, choose **This event**.',
            ],
            app: 'Not billed. The therapist counts as free then.',
          },
          {
            when: 'Cancel late, or no-show',
            schedule: [
              'Set **Status** to **Cancellation - Less than 24hr Notice** or **No Show**.',
              'Check the box **Use the free emergency cancellation**. It’s ticked by itself when the client still has one that month. Untick it to charge the fee and keep the free one.',
              'Save, and read the pop-up: it says if the free one was used and how many are left.',
            ],
            app: 'With the cancellation policy on, the client’s free emergency cancellation is used first, then the fee. The box and the pop-up only show while the policy is on. **Cancellations** shows who still has theirs.',
          },
          {
            when: 'Another time that week',
            client: [
              'Check the time against **Client availability**.',
            ],
            schedule: [
              'Drag it to the new day or time on **Calendar**, or change them with **Edit**.',
              'Click **Save changes** and choose **This event**.',
            ],
            app: 'It stays Recurring and says where it moved from. The usual time is back the next week.',
          },
          {
            when: 'Cancelled by mistake',
            schedule: [
              'Set the status back to the usual one.',
            ],
            app: 'The service and billing from before the cancellation come back.',
          },
        ],
      },
      {
        id: 'client-away',
        label: 'Away for some days',
        title: 'A client is away for some days',
        who: 'Scheduling team, admins and owners',
        guides: ['client-availability'],
        first: {
          title: 'First, record the days',
          client: [
            'Open the client’s **Time off** tab and click **Add**.',
            'Enter the days, or part of one day, and the reason. No clinical details in the note.',
            'If sessions are booked then, a pop-up lists them before anything is saved.',
          ],
        },
        question: 'What does the pop-up show?',
        branches: [
          {
            when: 'Sessions with enough notice',
            schedule: [
              'They’re ticked already. Untick one that goes ahead anyway, then confirm.',
              'Prepaid in a weekly group? Untick the dates they miss under **Programs & events**. Nothing is booked for them.',
            ],
            app: 'They stay on the calendar as cancelled by the client, and go through your cancellation rules. The therapist is free then.',
          },
          {
            when: 'Sessions at short notice',
            schedule: [
              'These are late cancellations, so they aren’t ticked. The pop-up says if a fee applies.',
              'Tick the ones the family agreed to. The others stay booked, with a warning.',
            ],
            app: 'Ticked ones get the short notice status and go through your cancellation rules.',
          },
          {
            when: 'No pop-up: nothing is booked yet',
            app: 'Their recurring sessions still go on the schedule on those days, as cancelled by the client and not billed. The regular ones carry on when they’re back.',
          },
          {
            when: 'They’re coming back sooner',
            client: ['Change or remove the time off. The pop-up lists the sessions cancelled for it.'],
            schedule: ['Check the therapist is still free, then keep the ones that go ahead ticked and confirm.'],
            app: 'They go back to how they were, billing included.',
          },
        ],
      },
      {
        id: 'pause',
        label: 'Pauses services',
        title: 'A family pauses',
        who: 'Anyone who can edit clients',
        guides: ['service-hold'],
        question: 'What is on hold?',
        branches: [
          {
            when: 'One service',
            client: [
              '**Goals and Services**, **Services and goals**: open the **…** menu on the service and click **Pause**. Pick the first day on hold (it can be ahead) and the day they expect to restart, or leave that empty.',
            ],
            schedule: [
              'Sessions before the first day on hold stay. The pop-up lists the ones planned from then until they’re back. Choose cancel for the client, delete, or keep.',
              'Late ones are only cancelled if you tick **Cancel the late ones too**.',
            ],
            app: 'Other services carry on. Nothing can be booked for this one from the first day on hold until you resume it. A reminder comes about a week before the restart day.',
          },
          {
            when: 'Everything',
            client: [
              'Pause each service first, so you’re asked about its sessions.',
              'Then set the client’s **Status** to **On hold**.',
            ],
            schedule: [
              'Check that nothing is left on the client’s **Schedule** tab.',
            ],
            app: 'No new sessions are made while they’re on hold. Drafts made before get a warning and aren’t published. Their recurring sessions stay on the profile, ready for when they come back.',
          },
          {
            when: 'They’re ready to come back',
            client: [
              'Confirm with the family, then click **Resume** on the service (**Set first day back** if the pause hasn’t started) and pick their first day back.',
              'If the whole client was on hold, set **Status** back to **Active**.',
            ],
            schedule: [
              'In the same pop-up, tick the missing sessions to bring back. Ones with something to check start unticked.',
              'Check that the recurring sessions still suit them and the therapist.',
            ],
            app: 'The app never resumes a service by itself, and nothing can be booked for it until you do. The pause stays in the service’s history. If they stop again, click **Pause** in the service’s **…** menu again.',
            next: 'regular',
          },
          {
            when: 'The restart date moved',
            client: [
              '**Goals and Services**, **Services and goals**: click **Change dates** under the service.',
            ],
            app: 'The reminder is set again for the new date.',
          },
        ],
      },
      {
        id: 'stop',
        label: 'Stops a service or leaves',
        title: 'A family stops a service, or leaves the clinic',
        who: 'Anyone who can edit clients',
        guides: ['service-hold', 'client-last-day'],
        question: 'What is ending?',
        branches: [
          {
            when: 'One service',
            client: [
              '**Goals and Services**, **Services and goals**: open the **…** menu on the service, click **End** and pick its last day.',
            ],
            schedule: [
              'The pop-up lists what is planned after that day. Choose cancel, delete or keep.',
            ],
            app: 'It stays listed as Ended. **Bring back** undoes it.',
          },
          {
            when: 'All services',
            client: [
              'Enter the client’s **Last day**.',
            ],
            schedule: [
              'Sessions booked after that day are _not_ removed. Cancel or delete them.',
              'Leave their recurring sessions as they are: they stay on the profile as a record, and none is drafted or published after the last day. Their therapist shows as free then.',
              'If they come to a weekly group, open it under **Programs & events** and click **Take out…** beside their name.',
            ],
            app: 'The day after, their status changes to Stopped service. Draft sessions after the last day get a warning and aren’t published. The last day itself is published as usual.',
          },
          {
            when: 'They’re continuing after all',
            client: [
              'One service: click **Bring back**.',
              'Whole client: set **Status** to **Active** and clear the **Last day**.',
            ],
            schedule: [
              'Add back any sessions you cancelled, and check the **Until** dates.',
            ],
          },
        ],
      },
      {
        id: 'availability',
        label: 'Can come at different times',
        title: 'A client can come at different times',
        who: 'Scheduling team, admins and owners',
        guides: ['client-availability'],
        first: {
          title: 'First, update their times',
          client: [
            'Open the **Availability** tab. Click a day to change its times, or **Add place** for somewhere else, then **Save availability**.',
            'List every time they can come. Once one is listed, sessions outside the list are flagged.',
            'For a school term, use **Edit dates**. If the times change later, give the current ones an end date there, then click **New schedule**.',
            'If sessions ahead no longer fit, a pop-up lists them before anything is saved. **Save anyway** keeps them with a warning.',
          ],
        },
        question: 'Does the regular session still fit?',
        branches: [
          {
            when: 'Yes',
          },
          {
            when: 'No, same therapist can move',
            therapist: [
              'Check the new time is inside their hours.',
            ],
            schedule: [
              'Edit the session and choose **This and following events**.',
            ],
            next: 'regular',
          },
          {
            when: 'No, needs someone else',
            client: [
              'Add the new therapist to the service under **Goals and Services**.',
            ],
            schedule: [
              'Look for the slot in **Slot Finder**, then change the therapist and choose **This and following events**.',
            ],
            next: 'regular',
          },
        ],
      },
      {
        id: 'wishes',
        label: 'Asks for or refuses a therapist',
        title: 'A family asks for, or refuses, a therapist',
        who: 'Anyone who can edit clients',
        guides: ['client-flags'],
        question: 'What do they want?',
        branches: [
          {
            when: 'They prefer someone',
            client: [
              '**Goals and Services**, **Services and goals**: click the pencil on the service and pick the therapist.',
            ],
            app: 'That therapist is suggested first.',
          },
          {
            when: 'Only that person',
            client: [
              'In the same place, pick the therapist and switch on **Only them**.',
            ],
            app: 'Nobody else is suggested for cover. If they leave, the client’s Overview shows a red issue.',
          },
          {
            when: 'Never that person',
            client: [
              '**Preferences**, **Therapists to avoid**: add the therapist and a reason.',
            ],
            schedule: [
              'Give any session already booked with them to someone else.',
            ],
            app: 'The therapist’s profile shows it too, on the Clients tab under Clients to avoid. They can’t be booked together again.',
          },
          {
            when: 'To hear before any change',
            client: [
              '**Preferences**, **Flags**: switch on **Give notice before a change** and save.',
            ],
            app: 'Everyone who changes their sessions is reminded to tell the family.',
          },
        ],
      },
    ],
  },
  {
    name: 'New client',
    procedures: [
      {
        id: 'new-client',
        label: 'New client starts',
        title: 'A new client starts',
        who: 'Admins and owners fill in the profile. The scheduling team plans the schedule.',
        guides: ['client-new', 'client-missing-info', 'weekly-goals', 'propose-schedule', 'accept-schedule'],
        first: {
          title: 'First, fill in the profile',
          client: [
            'On **Clients**, click **Add client**, enter the name and pick the **Template** (needs access to add clients). They start with the status **New**. A client added in Clockify appears after the next sync.',
            'Add their **Date of birth**, parents and contacts, the services they take and their **Start date**. If they were added in Clockify, pick the price group too, if you see billing.',
            '**Goals and Services**: click **Add goal** for each discipline the family agreed to, then **Add** in its block for each service, with a location and a therapist.',
            '**Availability**: click **Add times** and enter when they can come.',
            '**Preferences**: set the flags and therapists to avoid.',
          ],
        },
        question: 'Is the weekly schedule agreed?',
        branches: [
          {
            when: 'Yes',
            client: [
              'Set **Status** to **Active**.',
            ],
            schedule: [
              'On **Weekly recurring sessions**, click **New recurring session** and add each weekly session. The location is filled in from the service; pick the room.',
            ],
            app: 'The weekly job books the coming weeks, never before the start date.',
          },
          {
            when: 'Not yet',
            client: [
              '**Proposal** tab: **Start a proposal**, then **Recommend schedule**.',
              'Under **Days to sort out**, see who could take each one-off session. Click **Give it to them** now, or wait until the family says yes.',
              'To choose a therapist yourself, open the session and click the button beside **Therapist**. Look under **Free every week** first. For someone under **Free every week, once these are sorted out**, hand over, move or plan around each session it lists.',
              'When it’s right, click **Mark as proposed** and send the family the **Summary**. If it says a time is already proposed to another client, click **Go back** and pick another time or therapist.',
              'They say yes: click **Accept** and pick the start date. Sort out any day listed there first. They want changes: **Record the reply**, then **Make version 2**.',
              'Started one by mistake? Click **Delete** before it’s marked as proposed. After that, **Withdraw** ends it and keeps it on record.',
              'Set **Status** to **Active** once they accept.',
            ],
            app: 'Therapists’ times are held while the family decides. Accepting makes the recurring sessions.',
          },
          {
            when: 'One visit only for now',
            schedule: [
              'Book a **New session** and leave **Session type** on **One-time**.',
            ],
            next: 'new-session',
          },
        ],
      },
    ],
  },
  {
    name: 'Regular schedule',
    procedures: [
      {
        id: 'regular',
        label: 'Regular session changes',
        title: 'A regular session changes',
        who: 'Scheduling team, admins and owners. Make the change on the first session it affects, then answer the question.',
        guides: ['standing-sessions', 'edit-made-sessions', 'service-locations', 'weekly-goals'],
        first: {
          title: 'First, make the change once',
          schedule: [
            'Open the first session that changes, click **Edit**, make the change and save (or drag it on **Calendar** and save). The app asks which events to change.',
          ],
        },
        question: 'How long is it for?',
        branches: [
          {
            when: 'Just one day',
            schedule: [
              'Choose **This event**.',
            ],
            app: 'A new time stays Recurring. Another therapist for one day becomes Coverage by itself.',
          },
          {
            when: 'A few weeks',
            schedule: [
              'Choose **Selected appointments** and tick the dates.',
            ],
            app: 'The recurring session stays as it was.',
          },
          {
            when: 'For good',
            therapist: [
              'New therapist: check that they offer the service and work then.',
            ],
            client: [
              'New therapist: add them to the service under **Goals and Services**.',
              'More or fewer hours: click the discipline’s goal, then **New goal from a date**.',
            ],
            schedule: [
              'Choose **This and following events**.',
            ],
            app: 'The recurring session changes from that date, so later weeks follow.',
          },
          {
            when: 'It goes to every 2 weeks',
            client: [
              '**Goals and Services**: click the discipline’s goal, then **New goal from a date**, and pick **Every 2 weeks**.',
              '**Recurring sessions**: open the session, set **Repeats** to **Every 2 weeks** and check **First session** and the next dates.',
            ],
            schedule: [
              'The app lists what is already planned in the weeks off. Untick a session the client is still coming to, then save.',
            ],
            app: 'A session you keep in a week off stays booked and is flagged until someone cancels or deletes it.',
          },
          {
            when: 'The whole service moves to another clinic',
            therapist: [
              'Check that they work at the new clinic at those times.',
            ],
            client: [
              '**Goals and Services**: change the **Location** on the service. When sessions are listed, choose to move them.',
            ],
            schedule: [
              'Pick a new room on each session that moved.',
            ],
            app: 'New sessions of that service are filled in with the new clinic. Sessions left at the old one are flagged.',
          },
          {
            when: 'It’s stopping',
            client: [
              'If the whole service is ending, use **End** in the service’s **…** menu instead.',
            ],
            schedule: [
              'On **Weekly recurring sessions**, set the **Until** date to the last day it happens.',
              'Say yes when the app offers to change the sessions already made.',
            ],
            next: 'stop',
          },
        ],
      },
      {
        id: 'new-session',
        label: 'Book a new session',
        title: 'Book a new session with the right type',
        who: 'Scheduling team, admins and owners',
        guides: ['recurring-appointments', 'session-type', 'move-sessions'],
        question: 'Will it repeat?',
        branches: [
          {
            when: 'Every week',
            schedule: [
              'Click **New session** and switch on **Repeats**. Pick the days.',
              'Already booked once? Open it and click **Add to recurring sessions**.',
            ],
            app: 'The type is Recurring. The first weeks are booked now.',
          },
          {
            when: 'Every 2 weeks',
            client: [
              '**Goals and Services**: set the goal to **Every 2 weeks** too, such as 1 session every 2 weeks.',
            ],
            schedule: [
              'Click **New session**, switch on **Repeats** and pick **Every 2 weeks**. It counts from the week of **Starts on**.',
              'Already booked once? Open it, click **Add to recurring sessions** and pick **Every 2 weeks**.',
            ],
            app: 'Nothing is made in the weeks between, and the therapist is free then for another client.',
          },
          {
            when: 'Just this once',
            schedule: [
              'Leave **Session type** on **One-time**.',
              'Like one already booked? Right-click it on **Calendar**, click **Duplicate** and drag the copy to its day.',
              'Add the reason as a note on the appointment afterwards.',
            ],
            app: 'It isn’t copied to the next week.',
          },
          {
            when: 'Standing in for someone',
            therapist: [
              'If that therapist is away, enter their time off and use **Decide** instead.',
            ],
            schedule: [
              'Set **Session type** to **Coverage** and check **Covering for**.',
            ],
            app: 'It doesn’t make the client one of the covering therapist’s regular clients.',
            next: 'decide',
          },
        ],
      },
      {
        id: 'weekly-group',
        label: 'Weekly group',
        title: 'A group that runs every week',
        who: 'Scheduling team, admins and owners. Deleting booked sessions needs an owner or admin.',
        guides: ['weekly-group', 'group-program-accounts'],
        question: 'What is happening?',
        branches: [
          {
            when: 'A new group starts',
            therapist: [
              'Check that the therapist who leads it works then.',
            ],
            schedule: [
              'Open **Programs & events**, click **New program** and pick **Every week**. Enter the day, time and **Lead therapist**.',
              'Click **Add clients**, choose how each one pays, and save.',
              'Check the warnings, then click **Book in Clockify**.',
            ],
            app: 'The coming dates are made for you. After you’ve booked once, new dates are booked by themselves.',
          },
          {
            when: 'A client joins',
            client: [
              'Regular session: add the group’s service to the client first.',
            ],
            schedule: [
              'Open the group, click **Add clients**, choose how they pay and untick the dates before they start.',
              'Save, then click **Book in Clockify**.',
            ],
            app: 'They’re on every new date from then on.',
          },
          {
            when: 'A client leaves the group',
            schedule: [
              'Click **Take out…** beside their name and pick the first day they’re not coming.',
              'The pop-up lists their booked sessions. Delete them, or keep them and cancel each on **Appointments**.',
            ],
            app: 'Earlier dates still show them.',
          },
          {
            when: 'The lead is away one week',
            therapist: [
              'Enter their time off as usual.',
            ],
            schedule: [
              'Booked date: click the amber tile on the calendar, then **Decide**.',
              'Not booked yet: change the therapist on that date under _Coming dates_.',
            ],
            app: 'The group shows whoever covers that date. The other weeks don’t change.',
            next: 'decide',
          },
          {
            when: 'A new lead, day, time or room for good',
            therapist: [
              'New lead: check that they work then.',
            ],
            schedule: [
              'Click **Change group** and make the change.',
              'Read what happens to each coming date. If some are booked, choose whether to delete and book them again, or leave them.',
              'Tell the families.',
            ],
            app: 'New dates follow the change.',
          },
          {
            when: 'No group one week',
            schedule: [
              'Delete that date’s booked sessions on **Appointments**.',
              'Then remove the date under _Coming dates_ and save.',
            ],
            app: 'A removed date isn’t made again. On a clinic holiday no date is made at all.',
          },
          {
            when: 'The group ends',
            schedule: [
              'Click **Change group** and enter the **Last date (optional)**.',
              'Choose what happens to the sessions booked after it.',
            ],
            app: 'No dates are made after it. The earlier ones stay on record.',
          },
        ],
      },
    ],
  },
  {
    name: 'Clinic',
    procedures: [
      {
        id: 'holiday',
        label: 'Clinic closes for a day',
        title: 'The clinic closes for a day',
        who: 'Owners and admins',
        guides: ['holidays'],
        first: {
          title: 'First, add the holiday',
          schedule: [
            'Open **Settings**, **Configuration**, **Holidays** and click **Add holiday**.',
            'Pick the whole clinic or one location, and all day or part of it.',
          ],
        },
        question: 'Were sessions already booked?',
        branches: [
          {
            when: 'Yes',
            schedule: [
              'Click **Mark as Holiday** beside it to mark them all.',
              'Tell the families.',
            ],
            app: 'Marking changes billing only if the cancellation policy is on.',
          },
          {
            when: 'No',
            schedule: ['Tell the families.'],
            app: 'Recurring sessions go on the schedule by themselves with the holiday status, not billed. Anything else can only be booked then as a holiday: New session, then Book as Holiday.',
          },
        ],
      },
    ],
  },
];

export const PROCEDURES: Procedure[] = PROCEDURE_GROUPS.flatMap((g) => g.procedures);

/** They apply in every situation. */
export const PROCEDURE_RULES: { title: string; text: string }[] = [
  { title: 'Update the profile first, then the schedule', text: 'Saving a profile never moves or cancels a booked session. The app flags the ones that no longer fit, and you fix them.' },
  { title: 'Change sessions in VitalHIS, not in Clockify', text: 'Your cancellation rules don’t run on a status changed in Clockify.' },
  { title: 'Choose how far a change goes', text: '**This event** for one day. **This and following events** when it’s for good.' },
  { title: 'End things with a last day. Don’t remove them', text: 'Remove is only for something added by mistake. A last day keeps the history.' },
  { title: 'Ask the family before you save', text: 'Always, if the client is set to **Give notice before a change**.' },
  { title: 'Read a warning before you click “anyway”', text: 'You can save past most warnings, but the session stays flagged until the cause is fixed.' },
];

/** Suggested, not enforced by the app. */
export const PROCEDURE_WEEKLY_CHECK: { title: string; text: string }[] = [
  { title: 'Time off', text: 'Clear the number on **Team** in the menu: requests and new hours waiting for an answer.' },
  { title: 'Calendar', text: 'Look for amber dashed tiles. Each is a session whose therapist is away and nobody has decided yet.' },
  { title: 'Appointments', text: 'Pick the dates, such as **Next 12 weeks**, turn on **Has warnings** and work down the list, soonest first.' },
  { title: 'Weekly recurring sessions', text: 'Open **To check**. Fixing these here stops the same problem coming back every week.' },
  { title: 'Notifications', text: 'Services to confirm, paused services due back, and last days that have passed.' },
];

/** Every warning a session or standing session can show. */
export type ProcedureWarningKind = DraftWarning['kind'] | StandingWarning['kind'] | AvailabilityConflict['kind'];

/** What each warning means and the procedure that fixes it. `says` is the app's own text, with … where it fills something in. */
export const PROCEDURE_WARNINGS = [
  { kinds: ['time_off_undecided'], says: ['Therapist time off: decide who covers it', 'Therapist cancelled: decide who covers it'], means: 'Their therapist is away or cancelled, and nobody has decided yet.', go: 'decide' },
  { kinds: ['time_off'], says: ['On time off', 'Time off requested for this day'], means: 'The therapist is away, or has asked to be. Approve or decline a request first.', go: 'time-off' },
  { kinds: ['not_time_off'], says: ['Marked as therapist time off, but they aren’t away then'], means: 'The status was copied with a week in Clockify, or the time off was removed. Set the usual status back.', go: 'cover-changes' },
  { kinds: ['coverage_again'], says: ['Coverage again at the same time as last week'], means: 'The same cover two weeks running. Give it back to the usual therapist, unless the cover carries on.', go: 'regular' },
  { kinds: ['off_week'], says: ['Its recurring session is every 2 weeks, and this is an off week'], means: 'It was made before the recurring session went to every 2 weeks, or the weeks were switched. Cancel or delete it if the client isn’t coming.', go: 'cancel' },
  { kinds: ['outside_hours', 'hours_change', 'no_hours'], says: ['Outside their hours', 'Not working this day', 'No hours set to check against'], means: 'The session is outside the therapist’s weekly hours, or they have none entered.', go: 'hours' },
  { kinds: ['wrong_location', 'other_location'], says: ['Therapist works elsewhere then', 'This client usually has this service at…'], means: 'The therapist works at another location then, or it isn’t where the client usually has this service.', go: 'hours' },
  { kinds: ['travel_gap'], says: ['… min needed to travel', 'Prefers one location a day'], means: 'Their sessions at two locations, or at the clinic and in a home, are too close together. Move one of them.', go: 'regular' },
  { kinds: ['service_not_offered', 'wrong_setting'], says: ['The therapist doesn’t offer this service', 'The therapist offers this service from…', 'Doesn’t do … sessions'], means: 'The service isn’t on the therapist’s list, is outside its first and last day, or is somewhere they don’t work, such as in home.', go: 'services' },
  { kinds: ['not_employed', 'last_day'], says: ['After their last day', 'Before they start', 'Runs past their last day'], means: 'The therapist has left by then, or hasn’t started yet.', go: 'leaving' },
  { kinds: ['not_bookable', 'new_client'], says: ['Not taking sessions', 'Takes no new clients'], means: 'The therapist’s **Booking** is set that way. Choose someone else, or change it if it’s out of date.', go: 'leaving' },
  { kinds: ['staff_booked', 'therapist_clash', 'client_booked', 'client_clash'], says: ['Therapist already has a session then', 'Client already has a session then', 'Client has another recurring session then'], means: 'Two sessions at the same time. Move or cancel one. Supervision during a session of the same therapy, and a therapist assistant, aren’t counted. If it’s a shared account for group programs, an owner or admin can add it to **Group program accounts** in Settings.', go: 'regular' },
  { kinds: ['dyad', 'dyad_refused'], says: ['Dyad: two clients with this therapist', 'Can’t be a dyad'], means: 'Two clients share the therapist then. It’s fine if both agreed to a dyad. If someone said no, move one.', go: 'regular' },
  { kinds: ['room_full'], says: ['The room is full then'], means: 'Pick another room or time for this session.', go: 'cancel' },
  { kinds: ['client_away'], says: ['Client away then'], means: 'The family told you they’re away, too late to cancel for free, or the session was booked before. Decide if it’s cancelled.', go: 'client-away' },
  { kinds: ['outside_availability'], says: ['Outside when the client can come'], means: 'The time isn’t on the client’s list.', go: 'availability' },
  { kinds: ['service_held', 'service_ended'], says: ['Service on hold', 'Service ended on…'], means: 'The client isn’t taking that service on that day.', go: 'pause' },
  { kinds: ['before_client_start'], says: ['Starts before the client’s start date'], means: 'Correct the client’s **Start date**, or start the session later.', go: 'new-client' },
  { kinds: ['keep_therapist'], says: ['Client keeps their therapist: …'], means: 'Someone else is booked for a service set to **Only them**.', go: 'wishes' },
  { kinds: ['client_excluded'], says: ['Can’t be booked with this client'], means: 'The client and therapist are on each other’s avoid list.', go: 'wishes' },
  { kinds: ['gender_rule'], says: ['Male therapist with a female client'], means: 'The clinic’s gender rule. Give the session to someone else.', go: 'regular' },
  { kinds: ['tell_family'], says: ['Moved from its recurring session: tell the family first'], means: 'This family wants to hear before a change.', go: 'cancel' },
  { kinds: ['needs_assistant'], says: ['add a recurring therapist assistant session at the same time'], means: 'The client needs a therapist assistant for this service and none is planned.', go: 'new-session' },
  { kinds: ['sibling_apart', 'not_stacked', 'split_days'], says: ['Different pick-up from…', 'Not next to another of their sessions', 'On an ABA day: OT and speech go on another day', 'OT and speech aren’t in one visit'], means: 'It doesn’t match how the family wants their visits grouped. Move it if you can.', go: 'regular' },
  { kinds: ['clinic_closed'], says: ['Clinic closed: …'], means: 'The session is on a holiday. A recurring one goes on the schedule as a holiday by itself; any other isn’t published.', go: 'holiday' },
  { kinds: ['client_left'], says: ['After the client’s last day', 'The client has stopped service'], means: 'The client has left by then. A draft isn’t published: remove it. Cancel or delete one that’s booked. If the client is still coming, correct their **Last day** or **Status**.', go: 'stop' },
  { kinds: ['client_on_hold'], says: ['The client is on hold'], means: 'The client’s **Status** is On hold. A draft isn’t published: remove it. Cancel or delete one that’s booked. If they’re back, set **Status** to **Active**.', go: 'pause' },
] as const satisfies readonly { kinds: readonly ProcedureWarningKind[]; says: readonly string[]; means: string; go: string }[];

/** A new warning kind must get a row above: this stops compiling, naming the kind, until it has one. */
type WithoutRow = Exclude<ProcedureWarningKind, (typeof PROCEDURE_WARNINGS)[number]['kinds'][number]>;
export const EVERY_WARNING_HAS_A_PROCEDURE: [WithoutRow] extends [never] ? true : WithoutRow = true;

/** For a chat answer or the assistant: one procedure without the page's display details. */
export function procedureText(p: Procedure) {
  const plain = (s: string) => s.replace(/\*\*(.+?)\*\*/g, '$1').replace(/_(.+?)_/g, '$1');
  const steps = (s: ProcedureSteps) => ({
    therapistProfile: s.therapist?.map(plain) ?? 'no change',
    clientProfile: s.client?.map(plain) ?? 'no change',
    schedule: s.schedule?.map(plain) ?? 'no change',
  });
  return {
    title: p.title,
    who: p.who,
    ...(p.first ? { first: steps(p.first) } : {}),
    question: p.question,
    answers: p.branches.map((b) => ({
      answer: b.when,
      ...steps(b),
      ...(b.tile ? { calendarThenSays: b.tile.text } : {}),
      ...(b.app ? { theAppDoes: plain(b.app) } : {}),
      ...(b.next ? { nextProcedure: b.next } : {}),
    })),
  };
}
