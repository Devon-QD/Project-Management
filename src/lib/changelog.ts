/**
 * What's new: one entry per released version, newest first, written for
 * the people who use the app (not for developers).
 *
 * Every release adds an entry here; changelog.test.ts fails when the
 * package.json version has none.
 */
export type ChangelogEntry = {
  version: string;
  /** Release date, YYYY-MM-DD (Trinidad and Tobago time). */
  date: string;
  title: string;
  highlights: string[];
};

export const CHANGELOG: ChangelogEntry[] = [
  {
    version: "1.58.1",
    date: "2026-12-29",
    title: "One way of writing dates and money, and three small fixes",
    highlights: [
      "Dates read 29 Dec 2026 on every page, and a loss reads -TT$591,971.63. Files for spreadsheets keep 2026-12-29.",
      "The Gantt shows the same progress for a procurement package and its phases as Procurement does: a step in progress counts as half.",
      "The Forecast page no longer logs an error when it opens, and its chart shows its pop-up labels.",
      "Settings → Updates no longer says you have the latest version when it couldn't reach GitHub.",
    ],
  },
  {
    version: "1.58.0",
    date: "2026-12-29",
    title: "A project report that gives the answer first",
    highlights: [
      "The project report is now about four pages: where the project stands and the decisions needed, then time, then money and contract, then risks, site and sign-off.",
      "It says which late task holds up the others, and how far the planned finish can be trusted.",
      "The full lists are still there, in an appendix. When you print or download a PDF, choose the report, the appendix or both.",
      "Your own assessment and notes are printed on page 4. Reports you saved earlier open in the new layout with their saved figures.",
      "Wide tables fit the page, contract deadlines have plain names, and dates and amounts are written one way throughout.",
      "A task made for a contract deadline that has already passed no longer starts after it finishes.",
    ],
  },
  {
    version: "1.57.3",
    date: "2026-12-29",
    title: "No error screen on pages your role can't open",
    highlights: [
      "Opening a page your role can't see from a bookmark, a typed address or a refresh, such as Portfolio for Site Staff, showed \"Application error\" for about a second. You now go straight to a page you can see.",
    ],
  },
  {
    version: "1.57.2",
    date: "2026-12-28",
    title: "A click on a link always opens the page",
    highlights: [
      "Clicking a project or another link while a page was still loading could do nothing until you clicked again. The page now opens.",
    ],
  },
  {
    version: "1.57.1",
    date: "2026-12-28",
    title: "What was just saved shows everywhere at once",
    highlights: [
      "A file opens straight after it was uploaded. Before, it could say \"Not found\" for a while.",
      "Signing out ends that sign-in everywhere at once, also when the project is still open in another window.",
      "When several people save at the same moment, a page can no longer go back to older dates or drop a change that was just saved.",
      "Dragging the same bar twice in quick succession on the Gantt works. Before, the second drag could be refused as someone else's change.",
      "If the database can't take a change, you are told right away in more places: site diary, RFIs, punch items, documents, contracts and budget.",
    ],
  },
  {
    version: "1.57.0",
    date: "2026-12-28",
    title: "The critical path, links and summary dates match Microsoft Project",
    highlights: [
      "The critical path follows Microsoft Project's rules, so different tasks may be marked critical after this update. Finished tasks are never critical, work under way counts from its real start, and tasks you schedule by hand stay on their own dates.",
      "A summary's dates now follow its tasks everywhere they show. Before, a summary kept its old finish after a task under it got shorter. A summary set to manual still keeps its own dates.",
      "Recover the finish works on the same critical tasks as the Gantt, so the days it offers are the days the finish comes back.",
      "Look at the Gantt, in Recover the finish, Level resources and Switch to automatic, now goes to the first task that would change.",
      "Only tasks marked as milestones show as milestones. A one-day task now shows as a one-day bar.",
      "Link labels show lags in hours and elapsed time, and work given to nobody no longer counts as anyone's load.",
      "A task you just added stays on the list when you open it straight away, and someone else's change no longer goes missing from an open list when another person signs in at the same moment.",
    ],
  },
  {
    version: "1.56.0",
    date: "2026-12-28",
    title: "A new look, a Home page and one place for each thing",
    highlights: [
      "Home is new and opens when you sign in. It shows what is waiting on you, your next tasks, your projects and the latest news. My work and Inbox are now tabs on it.",
      "Every project has one line of tabs. Tasks, Board, Gantt and Workload are together under Plan. Pin a project, or pick a recent one, from the sidebar.",
      "The schedule has one row of buttons instead of four, so more of the chart shows. Filter holds the filters and fields, Display holds views and what to show, and Tools holds import, export, baselines, checks, levelling and the other commands.",
      "Progress bars carry a small upright mark where the plan says today should be. Teal is on plan, amber is slipping, red is late.",
      "The project overview opens with where the project is heading and why, then what is holding it up and what is coming next. The projects list puts the ones that need attention first.",
      "The task list is calmer: status, person, progress and finish. More columns, in the Filter menu, brings back dates, predecessors and variance. The task panel starts with one-tap progress buttons.",
      "New Site update for phones, opened from a task: how far along it is, what is holding it up, photos and a note, sent with one button.",
    ],
  },
  {
    version: "1.55.2",
    date: "2026-12-28",
    title: "More ways to see if a project is on time and on budget",
    highlights: [
      "Project health now compares progress with the saved baseline. Before, moving late work to later dates made a project look on plan again, so some projects may turn amber or red after this update. Projects with no baseline are rated as before.",
      "New on the Cost page and in the project report: Earned Schedule and SPI(t), which measure progress in days. Normal SPI always returns to 1.00 once the work is done; SPI(t) stays below 1.00 when it finished late.",
      "Also new: TCPI, the cost efficiency needed from here to finish on budget, with SV, CV and ETC. Each figure on the Cost page has a short line saying what it means.",
      "The Cost page has a Trend chart of SPI, SPI(t) and CPI. The figures are recorded once a day from this update on, so the chart appears on the second day.",
      "CPI and the cost forecast show a dash until a cost is posted. The Cost page used to show 1.00, which looked like a good result.",
      "The progress curve on a project's Overview now draws the planned line from the baseline, as the report does.",
    ],
  },
  {
    version: "1.55.1",
    date: "2026-12-27",
    title: "Every new install gets its own first password",
    highlights: [
      "A new install no longer starts with the same administrator password everywhere. The installer makes a random one and shows it once at the end; you choose your own when you first sign in. If it is lost, the installer's README shows how to get a one-time setup link.",
      "Nothing changes on installs that already have people: everyone signs in as before.",
      "Opening the app's plain address while signed in goes straight to Projects. It used to show \"Application error\" for about a second first, also right after choosing a first password.",
    ],
  },
  {
    version: "1.55.0",
    date: "2026-12-27",
    title: "Safer saving, a clearer project page, and purchasing from request to delivery",
    highlights: [
      "Saving is safer. Several kinds of change could be lost after a restart; they are now always written to the database, and the app says so when a change could not be saved. Emails that were queued but never sent now go out once an email service is set up.",
      "Each project opens on one Overview page with its progress curve, people on site, cost and the reasons behind its status. The tabs are grouped: Overview, Tasks, Schedule, Site, Money, Contract, Reports, Setup. Old links still work.",
      "On a phone, tasks show as cards. Diaries keep a draft on the phone if the signal drops, photos can be added several at a time and retried, and punch items take a photo, a person and a fix-by date. On the board, drag a card to change its status.",
      "New Portfolio page, opened from Projects: every active project with its status, budget, forecast, claims, late deliveries and what is waiting for a decision.",
      "Purchase requests and orders can have several items. A request is approved first, then you choose the supplier. Approvers are told straight away, and an order nobody decides in time goes to an Admin. Orders can be emailed to the supplier.",
      "Record what arrived and when, including part deliveries. A missed delivery is marked late the next morning and its tasks are flagged at risk. Supplier on-time and order figures now come from your real orders; the sample scores are gone.",
      "Approving a timesheet can add its cost to the budget. Claims now hold the amount and days claimed, and can be closed as agreed, rejected or withdrawn.",
      "Fixed: new checklist items vanished on installs opened over plain http, and Copy buttons did nothing there. Overview and Schedule now show the same progress, overdue and blocked figures.",
      "Tighter access: people see and change only what belongs to their own projects, and approvals respect each person's limit. Portal guests see only their own portal.",
      "Admins are told when the server's nightly backup fails or does not run, and Settings → Updates shows the last good one.",
      "Removed: screens that looked finished but did nothing, such as AI summaries, WhatsApp and SMS alerts, automations, and calendar and accounting connections.",
    ],
  },
  {
    version: "1.54.0",
    date: "2026-12-09",
    title: "Your team hears when a task changes",
    highlights: [
      "When someone changes a task, everyone else on that project's team gets a notice in the bell saying what changed: At risk or Blocked (with the note), back on track, completed, progress 40% → 60%, or a finish moved 12 Dec → 16 Dec. Only people on the project team are told, never the whole site. It works from the task panel, the Gantt table, the status buttons and schedule imports.",
      "At risk and Blocked also pop up for anyone online and are emailed straight away (outside your quiet hours). Several progress edits in a row by the same person become one notice, and a schedule import or a big paste becomes one summary.",
      "Opening a project shows Since your last visit: what teammates changed that you haven't seen, with a dot on those rows in Tasks and the Gantt. Mark all seen clears it.",
      "The Digest setting now sends its email: one at 07:00 with the changes you haven't seen yet (weekly: Mondays). Account → Notifications lets you turn the pop-ups for each kind of change off.",
    ],
  },
  {
    version: "1.53.0",
    date: "2026-12-07",
    title: "Updates install only when an Admin says so",
    highlights: [
      "Settings → Updates shows the version you run and whether a newer one is out, with what's new in it. The app checks every six hours, or when you press Check now. Admins see a dot on Settings while an update is waiting.",
      "Nothing installs by itself. An Admin presses Install update and confirms; the database is backed up first, then the app restarts on the new version (offline for a minute or two) and the page reconnects by itself. If the new version doesn't start, the previous one is started again.",
      "Installs made with the installer get the updater with them. A server set up another way, like this office one, shows new versions but is still updated by hand.",
    ],
  },
  {
    version: "1.52.0",
    date: "2026-12-07",
    title: "Install EdgeProjects on a new machine in one step",
    highlights: [
      "EdgeProjects now comes as one download that installs on any Linux machine with Docker. Unpack it and run install.sh. On a new machine it sets everything up with an empty database and one Admin who signs in as administrator with a starting password, and is asked to choose a new password straight away. No sample people or projects are added.",
      "Run the same installer on a machine that already has EdgeProjects and it upgrades it instead: it keeps the settings, people, passwords and projects, backs up the database first, and replaces only the app. It won't put an older version over a newer one.",
      "The sign-in page takes an email or a username. Accounts made with a plain name, such as administrator, sign in with just that name.",
      "Nothing else changes on this server: everyone signs in as before, and no administrator account is added here.",
    ],
  },
  {
    version: "1.51.0",
    date: "2026-12-07",
    title: "Editing a task no longer reschedules the whole project",
    highlights: [
      "Changing a task's progress, dates or links no longer moves the work left on every task under way to the status date. Before, completing one task could move hundreds of other tasks' finishes past today, so the overdue count dropped although nothing had caught up. Now an edit only moves the tasks its links and constraints push, as in Microsoft Project and Primavera P6.",
      "Moving unfinished work after the status date is a step you take: Update project → Reschedule unfinished work. Its preview now lists every task that will move, including the ones that only follow their links, and the project finish before and after. One Undo puts them all back. Setting the status date on its own moves nothing.",
      "Overdue now means behind plan: not finished and the planned finish (the baseline finish, or the task's finish when there is no baseline) has passed. Rescheduling can't hide late work any more. The overdue tile also says how many tasks are past their current finish date and need a status update, and task lists gain a Behind plan filter next to Past finish date.",
    ],
  },
  {
    version: "1.50.0",
    date: "2026-12-07",
    title: "Schedule checks on every update",
    highlights: [
      "Check schedule on the Gantt runs the 14-point check that owners and planners use on every schedule submission (the DCMA 14-point assessment): missing logic, leads, lags, link types, hard constraints, high and negative float, long tasks, invalid dates, resources, missed tasks, the critical path test, and the two indexes that compare progress with the baseline (CPLI and BEI). Each check shows its figure, the target and whether it passes. Open a check to see why it matters and which tasks to look at; click a task to find it on the Gantt.",
      "Checks that need a baseline (missed tasks, CPLI and BEI) say so until one is saved, and the resources check applies only once the schedule has resources. Summaries are left out of the counts, and a summary's links count for the tasks under it, as in Project.",
      "Every schedule import is now reviewed the way a reviewer reads an update before accepting it. Import history shows each update's checks (for example 11 of 12 pass, was 12 of 12) and flags checks the update broke and actual dates it changed. Open an update to see the forecast finish before and after, tasks that joined or left the critical path, tasks that lost float, actual dates that were rewritten, progress that went backwards, and changed durations, links and constraints, with every check before and after.",
      "When an import finishes, the wizard says how the updated schedule scored and points to History for the full review.",
    ],
  },
  {
    version: "1.49.0",
    date: "2026-12-07",
    title: "Updated schedules, handled the way the industry does",
    highlights: [
      "When a new version of a schedule comes in, Match now pairs tasks by the task ID the file keeps (Microsoft Project's Unique ID, Primavera's activity id) and uses the WBS number only for tasks that have no ID of their own, such as tasks built in the app. Before, inserting a task in Project renumbered the WBS of the tasks after it, so the app renamed and re-dated the next task as the new one and added the real one again without its comments or history. If none of a file's task IDs are in the project (a programme rebuilt in a new file), tasks are paired by WBS as before and the comparison says so. A CSV without an ID column also pairs by WBS.",
      "Projects that already have imported tasks open the import in Match, not Append, and choosing Append there warns that every task would be added again.",
      "Match asks once per project who updates progress: this app (the site) or the schedule file (the scheduler in Project or P6). When it is this app, the file's % complete and actual dates are left alone and are not listed as changes. The answer is remembered and can be changed on any update.",
      "Tasks made in the app that the file doesn't have are no longer ticked for removal, and Accept all leaves them alone; they go only if you tick them. A task paired by WBS whose name changes is shown with a warning and left unticked.",
      "Each import is an update with a number and a data date. The data date comes from the file's status date (Project) or data date (P6), or you can type it; Import history shows Update 5 · data date 30 Nov. When progress comes from the file, a matched update also moves the project's status date to the data date, and Undo last import puts the old one back.",
      "The compare list shows how many tasks were paired by task ID and by WBS, and whose progress it used. The import wizard no longer says it takes at most 500 tasks; it shows the real limit (50,000 by default).",
    ],
  },
  {
    version: "1.48.0",
    date: "2026-12-07",
    title: "Big schedules open faster, and the server needs less memory",
    highlights: [
      "The Schedule page opens faster on projects with resources. The resource load under the Gantt now arrives as each resource's worst day in each week, which is what the strip shows, instead of every resource's every working day. On a 5,000-task programme with 350 resources, the server's part drops from about half a second to a tenth, and the page carries 0.4 MB of load instead of 3.1 MB. Master schedules get the same lighter load. Peaks, weekly colours and showing a resource's tasks are exactly as before.",
      "Checking links (the warnings on manual tasks, and Respect links) and automatic scheduling are faster. On the 5,000-task Orion programme the link check takes 0.04 seconds instead of 0.1, and automatic scheduling about a third less time. The results are the same.",
      "Workload and Network now keep themselves up to date the way the task list does: when someone saves a task, they fetch only the tasks that changed instead of reloading the whole page. They reload once only when a saved task names a person or a calendar the page didn't have yet.",
      "Each server worker holds much less in memory. Deleted projects' schedules now stay in the database instead of in every worker, and the rest is held more compactly. On the live data, a worker's copy went from about 615 MB to 17 MB, and on the larger staging data from 523 MB to 169 MB. Workers also start faster: 1.5 seconds instead of 5 on the live data.",
      "When someone saves a change, the other workers now reload only the projects that changed, instead of every project's tasks. After a save to a 712-task project, that took 0.07 seconds instead of 1.6 on data with 41,000 tasks.",
      "The first start after this update renumbers the stored order of tasks once, which takes a few seconds. Nothing changes on screen.",
    ],
  },
  {
    version: "1.47.0",
    date: "2026-12-07",
    title: "Task lists stay quick on big projects",
    highlights: [
      "The task list and board no longer freeze when a big project redraws. Working out each task's Waiting on line looked through the whole project once for every row: about 2 seconds each time the list redrew on the 5,000-task Orion programme, and over a minute and a half at 25,000 tasks. It now takes a few thousandths of a second. Predecessor names in the list, parent names on the board and the workload view's task lookups got the same fix.",
      "When someone saves a change, open task lists, boards, workload and network views now fetch only the tasks that changed (about 55 KB on Orion) instead of the whole project (about 10 MB). The list and board also skip the page reload they did on top of that, which sent the whole project a second time.",
      "Long lists draw only what is on screen: the task list and each board column draw the rows near where you are looking, and more as you scroll. Lists of up to 200 tasks (120 cards in a board column) still draw everything.",
      "The task list and board have a Find box: type part of a task's name or WBS code to show only the tasks that match. On long lists, use it rather than the browser's Find (Ctrl+F), which only sees the rows on screen.",
      "Picking a task is type-to-search wherever it was a long menu: the parent in New task, timesheet rows, procurement packages, purchase orders and linking a task to a document. Type part of the name or WBS code; up to 50 matches show.",
      "The task list, board, workload and network pages load lighter: empty fields are left out when the page is sent, which takes the first load of Orion's tasks from 9.8 MB to 5.5 MB.",
    ],
  },
  {
    version: "1.46.1",
    date: "2026-12-07",
    title: "Task panel in a clearer order",
    highlights: [
      "The task panel now reads from top to bottom in the order you usually need it: Status and Health, Progress and the overdue flag first; then the work itself (Description, Checklist, Subtasks); then People (assignee, ball in court, resources); then Schedule (dates, scheduling, calendar, milestone, deadline, constraint and date history together); then Predecessors and Successors; then Details (priority, levelling priority, active, WBS, parent, fixed cost, cost code and your custom fields); and Activity at the end.",
      "Request input has moved from the top of the panel to the Activity heading, next to the comments and answers it belongs with. The question form opens there too, and a request you send shows up right below it. The Waiting on pill at the top still jumps to an open request.",
      "Delete is now the last thing in the panel.",
      "Project backup files (.pmtu) now keep each task's At risk and Blocked timeline with its notes and dates, so a restored project shows them in the panel and the report.",
    ],
  },
  {
    version: "1.46.0",
    date: "2026-12-07",
    title: "At risk and Blocked, with a timeline",
    highlights: [
      "Status and Status pulse are now one Status section. Status says where the work is (To do, In progress, Done…); Health beside it says how it is going: On track, At risk or Blocked. Blocked is the same thing in both: choosing it in either place opens the same form and sets the status to Blocked.",
      "Marking a task At risk or Blocked asks for a note, the day it started and a date it should be back on track by. Later notes, a change between At risk and Blocked, and a moved date (with the reason) are added to the same timeline in the task panel. Back on track ends it with a note on what fixed it, and Blocked tasks go back to the status they had.",
      "The project report lists every task that was at risk or blocked during the period under Assessment and notes: since when, the back-on-track date and how often it moved, how it stood at the end of the period, and every note written in the period. The narrative sums it up, and the table downloads as a CSV.",
      "Reminders: the day before the back-on-track date the assignee gets a heads-up. If the task is still at risk or blocked the morning after the date, everyone on the project team (and the assignee) is told in the app and by e-mail, then again every week until it is back on track or the date moves. Each person gets one e-mail a day at most, and their notification settings apply.",
      "Tasks that were already at risk or Blocked get a timeline with their recent notes; the panel asks for a back-on-track date. A late delivery or a blocking question starts one too.",
      "The task panel is quicker. It opens at once from the list. Ticks, status, title and description show as soon as you change them, and the saves follow one after another. Typing redraws only the box you type in. Predecessors, Successors and Parent are type-to-search lists instead of menus of every task. Working out which tasks would make a loop took about 3 seconds on a 5,000-task programme, every time the panel redrew (each key you typed); it now takes a few thousandths of a second.",
    ],
  },
  {
    version: "1.45.2",
    date: "2026-12-06",
    title: "Buttons no longer wait for unrelated work",
    highlights: [
      "Buttons on the schedule and in the task panel no longer stay greyed out, or on Saving…, until something else on the page has finished: the Gantt reading the plan again, a refresh after someone else's change, or an import running in the background. That could take seconds, and on a busy server minutes. In our test the import wizard's Next button is ready as soon as the file has been read, instead of 14 seconds later.",
      "Until a page is ready to respond, its buttons are marked as unavailable for screen readers and automated checks, instead of looking ready while a click did nothing. That gap is what made the Resources button seem dead just after an import opened the schedule.",
    ],
  },
  {
    version: "1.45.1",
    date: "2026-12-06",
    title: "Large schedules open faster",
    highlights: [
      "Opening a project page no longer makes the server prepare the project's other pages (Tasks, Schedule, Board and the rest) and the sidebar's pages in advance. The app fetches every page fresh when you open it, so that work was always thrown away. On a 25,000-task programme it came to 23 to 31 MB of pages each time the Schedule opened, all prepared while the server was still drawing the page you were waiting for. In our test that Schedule is now ready in 27 seconds instead of 55.",
      "Staying signed in while you work no longer makes the server send the whole page again. Once a minute, while you are active, the app tells the server you are still there; that used to come back with a fresh copy of the page you were on: about 5 MB and several seconds of server time on a 25,000-task schedule, 1.5 MB on the 5,000-task Orion programme.",
      "The menu you get by right-clicking a Gantt bar no longer closes by itself when the schedule finishes loading just after you open it. It still closes when you scroll, press Escape or click elsewhere.",
    ],
  },
  {
    version: "1.45.0",
    date: "2026-12-06",
    title: "Inactive tasks",
    highlights: [
      "A task can be made inactive, as Microsoft Project's Active = No: untick Active in the task panel. It stays in the plan with its status and dates, struck through with a hollow bar, but leaves the critical path, automatic scheduling, cost, resource load and % complete. Its successors follow their other links.",
      "Tick Active again and everything comes back, successors included.",
      "Project XML keeps it both ways: inactive tasks import as inactive (they used to import as normal tasks) and export with Active 0.",
    ],
  },
  {
    version: "1.44.0",
    date: "2026-12-06",
    title: "Network diagram for whole programmes",
    highlights: [
      "The Dependencies view is now the Network view, like Microsoft Project's Network Diagram. Each box shows the task's start, finish, duration and total float, with the critical path in red.",
      "It is no longer limited to 500 tasks. A big programme opens grouped by summary task: one box stands for a whole phase, with its dates and least float, and one line joins phases however many links run between them. + on a box opens that phase, and Show picks the outline level or every task.",
      "Only the boxes on screen are drawn, so programmes of thousands of tasks pan and zoom smoothly. Zoomed far out, boxes are drawn plain.",
    ],
  },
  {
    version: "1.43.0",
    date: "2026-12-06",
    title: "Sign in with Microsoft 365 or Google",
    highlights: [
      "People can sign in with their Microsoft 365 (Entra ID) or Google Workspace account. Once your IT administrator registers the app with Microsoft and adds its keys to the install, the sign-in page shows Sign in with Microsoft above the password form.",
      "Entra groups can set roles: map a group to Project Manager or Viewer and the person's roles follow their groups each time they sign in. New people can get an account on their first sign-in, or an administrator adds them first.",
      "The install can let only administrators use a password, so someone disabled in Microsoft 365 cannot get in with an old one. If Microsoft has already asked for multi-factor sign-in, the app does not ask for its own code as well.",
      "Settings → Security shows whether it is on, the redirect address to register, and anything missing.",
    ],
  },
  {
    version: "1.42.0",
    date: "2026-12-06",
    title: "Level resources hour by hour",
    highlights: [
      "Level resources can look for over-allocations hour by hour, as Microsoft Project's Hour by Hour basis. Two 4-hour jobs at 08:00 on a one-person crew used to fit because the day's total did. Now the second one moves to 13:00 the same day, keeps its 4 working hours, and says why: \"Delayed 4 hours (to 13:00): Crane crew busy on 'Lift A' until 12:00\". The dialog starts on Hour by hour when the project has tasks with times; Day by day works as before.",
      "Tasks that follow a moved job move by the hour too, and a lag given in hours is kept exactly. Whole-day tasks still move by whole days.",
      "Apply keeps the new times. An automatic task is held at its new time by a levelling delay of part of a day.",
    ],
  },
  {
    version: "1.41.0",
    date: "2026-12-06",
    title: "Levelling priorities 0–1000, and Clear levelling",
    highlights: [
      "Each task has a levelling priority from 0 to 1000, as Microsoft Project's Priority, in the task panel. Levelling delays lower numbers first. At 1000 (Do not level), levelling never moves the task. A task without its own number levels at its everyday priority: low 200, medium 500, high 700, critical 900.",
      "Level resources can wait tasks in Standard order (earliest start, then least float, then priority) or Priority, Standard (higher priority first), as in Project.",
      "Clear levelling, in the Level resources dialog, puts back what levelling did. It clears levelling delays, returns tasks levelling moved to their dates before, and takes out the pauses it added. You see every change on the Gantt first. A task someone has moved since levelling is left as it is and listed.",
      "Project XML keeps each task's Priority number both ways, and backups (.pmtu) keep it too.",
      "A baseline you have just saved stays in Save baseline's list, with its number, even when a page refresh that started before the save arrives after it.",
    ],
  },
  {
    version: "1.40.0",
    date: "2026-12-06",
    title: "Resource availability over time, and rate tables A–E",
    highlights: [
      "A resource can now have availability periods, as in Microsoft Project's Resource Availability table: a crane on hire from 15 March, or a steel gang of 2 that grows to 6. Over-allocation, the load strip, resource usage, the project report and levelling all use the units for each day. A day outside every period counts as not available, so levelling waits for the crane to arrive.",
      "Each resource has five cost rate tables, A to E, as in Project. Table A is the one you already had. Give B a night or weekend rate, then choose B on the assignments that need it, in the task's Resources tab. The task's cost and the project's cost use the table you choose. A table with no rates costs at table A.",
      "Project XML export and import carry the availability periods, all five rate tables, each assignment's rate table and Max units, so Project shows them as entered. Backups (.pmtu) keep them too.",
      "Save baseline shows the number a baseline just took straight away. A Gantt refresh that was already on its way could put the list back as it was before the save, so Baseline 1 looked free again until the next refresh.",
    ],
  },
  {
    version: "1.39.1",
    date: "2026-12-06",
    title: "Material priced by quantity, and faster usage views",
    highlights: [
      "Material from Microsoft Project is priced by the quantity used, as Project does, not by its rate per hour. On a large imported schedule the material cost had been a few percent of what the file says; the budget now equals the file's own task costs. Baselines saved from now on keep the right material cost; a baseline saved before this keeps the old figure until it is saved again.",
      "Task usage and Resource usage open again without reloading everything when nothing has changed, and typing hours recalculates only the tasks you typed in.",
      "The usage grid says how many material or cost assignments it leaves out.",
    ],
  },
  {
    version: "1.39.0",
    date: "2026-12-06",
    title: "Standard reports, and the Gantt table to Excel",
    highlights: [
      "The Gantt's Views menu has Reports, like Microsoft Project's built-in reports: Critical tasks, Milestones, Slipping tasks, Late tasks, Starting soon, Cost overview and Work by resource. Each one sets the Gantt's filter, columns, sort and grouping for that question and keeps your zoom and dates. Print one from the same menu and the printout is titled with the report's name. Save it as a view to change it and keep it.",
      "Export table to Excel or as CSV, from the Views menu: what the Gantt table shows now, as it shows it. That means the filter, sort, groups with their totals and the collapsed outline, with the table's columns in order and then the field columns. Numbers and costs arrive as numbers, so Excel can add them up.",
      "CSV files from the app (the Gantt table, task and resource usage) no longer let a name that starts with =, +, - or @ run as a formula when opened in Excel. It now shows as text, with an apostrophe in front.",
      "Reloading a schedule no longer leaves a second, hidden copy of the Gantt in the page (it doubled the page's size until it went away).",
      "A baseline just saved keeps its number in Save baseline: a refresh could briefly show Baseline 1 as free again.",
    ],
  },
  {
    version: "1.38.0",
    date: "2026-12-06",
    title: "Baselines keep duration, work and cost",
    highlights: [
      "Save baseline now keeps each task's duration, work and cost as well as its dates, and the cost spread day by day, as Microsoft Project's Set Baseline does. Earned value measures planned cost against what was kept, so changing crews or rates later no longer moves the baseline. The baseline made when an EOT is approved, and the one an import makes, keep them too. Baselines saved before this release have dates only and are costed as before.",
      "New task fields from the latest baseline: Baseline Duration, Baseline Work, Baseline Cost, Cost Variance and Work Variance. Add them as Gantt columns from Fields, filter and group by them (groups total the work, cost and variances), or use them in formulas, as [Baseline Cost] and the rest.",
      "Save baseline now asks for a name and, if you like, a Microsoft Project baseline number: Baseline, or Baseline 1 to 10. Giving a baseline a number another one has leaves the older one unnumbered, as in Project.",
      "Microsoft Project XML: Baselines 1 to 10 in a file are now read, each becoming a baseline named after it (“Baseline 3 · plan.xml”) with its dates, duration, work and cost, and the file's Baseline keeps its duration, work and cost too. Imports used to keep the Baseline's dates only and list the rest as dropped. The export writes Baseline and Baselines 1 to 10 with all four; a task with no baseline dates of its own gets the newest baseline's, as the Gantt compares.",
    ],
  },
  {
    version: "1.37.0",
    date: "2026-12-06",
    title: "Columns, filters and Group by",
    highlights: [
      "The Gantt's Fields button now offers Microsoft Project's task fields as columns, beside your custom fields: Total Float, Free Float, Baseline Start and Finish, Start and Finish Variance, Actual Start and Finish, Work, Cost, Resource Names, Predecessors, Successors, Constraint, WBS and Critical. Up to 20 field columns; they sort and filter like any other.",
      "Filter by up to 10 conditions on any of those fields, or on Name, Start, Finish, Duration, % Complete, Status, Priority, Deadline, Milestone, Summary and Outline Level, joined by Every condition (And) or Any condition (Or). Tick Highlight to keep every task on screen and mark the ones that match in amber instead, as Project's highlight filters do.",
      "Group by any field, as in Project: tasks gather under one heading per value (dates by month, empty values last under “No …”), each heading with its tasks' dates, duration, % complete and a bar, and totals in the field columns: Work and Cost added up, the smallest Total Float, the latest Baseline Finish. Summary tasks are left out while grouped. Click a heading to fold it; the Edit table is off while grouped.",
      "A saved view keeps the columns, the conditions, Highlight and the grouping, and its printout shows the same groups with totals and the highlighted tasks. Views saved before this release keep their one filter.",
    ],
  },
  {
    version: "1.36.0",
    date: "2026-12-06",
    title: "Elapsed durations and lags",
    highlights: [
      "Durations and lags can now be elapsed time, as Microsoft Project's “ed” and “eh”: time that runs round the clock, every day, whatever the calendars say. Concrete that cures for 3 elapsed days over a weekend is ready on Monday, not on Wednesday.",
      "In the Gantt's Edit table, type a duration as 3ed (elapsed days), 36eh (elapsed hours) or 1ew (elapsed weeks). The task then runs on the project's new “Elapsed (every day, 24 hours)” calendar, made the first time it is needed. Typing a working duration again (2d, 4h) puts the task back on the project calendar, and Undo switches it back.",
      "Lags can be elapsed too: type 4FS+3ed or 5SS-12eh in the Predecessors column, or pick ed or eh beside the lag in a task's links. An elapsed lag counts straight through weekends and holidays, then the next task starts at the first working time after it, as in Project. Automatic scheduling and the critical path both count it that way, and the reason a task starts when it does says “+3ed lag”.",
      "Microsoft Project files keep both: elapsed durations and lags are read from an XML file as they were entered and written back the same way. Imports used to note elapsed durations as “shown on working days”, and counted elapsed lags as working days.",
    ],
  },
  {
    version: "1.35.0",
    date: "2026-12-06",
    title: "Status date and Update Project",
    highlights: [
      "A project can now have a status date, as in Microsoft Project: the date progress is measured to. Click Update project… on the Schedule page's Gantt to set it. The Gantt draws it as a dashed green line marked STATUS. Earned value, the report's planned % and schedule variance, where automatic scheduling resumes unfinished work, and Reschedule remaining work on a split task all use it. With no status date set, today is used, as before.",
      "Update project brings progress up to the status date in one go, as Project's Update Project does. Update work as complete sets each task that should have started to the share of its working days due by then (or, with “0% or 100% only”, completes just the tasks due to finish), with actual dates from the plan. Progress already reported is never lowered.",
      "Or reschedule unfinished work to start after the status date: a task that is behind splits where its work stopped and the rest resumes on the next working day; one that should have started and hasn't moves there whole; an automatic task that hasn't started gets “Start no earlier than” that day. Locked dates, pinned constraints and tasks started with no % complete are listed for you to decide instead.",
      "Every change is listed before anything is saved. Apply saves them as one change with the reason “Update Project as at” the date, and one Undo (Ctrl+Z) takes them all back.",
      "Show › Progress line draws Project's progress line on the Gantt: a line down the status date that bends to how far along each task under way really is. A peak to the left is behind schedule, to the right ahead.",
    ],
  },
  {
    version: "1.34.0",
    date: "2026-12-06",
    title: "Exports checked for Microsoft Project",
    highlights: [
      "Every Microsoft Project XML export is now checked before you download it, against Microsoft's schema and against the rules Project applies when it opens a file: the outline has no gaps, every link points to a task in the file, no task is linked to its own summary or subtask, links don't go round in a circle, dates fall between 1984 and 2149 (the years Project can hold), and every calendar a task or the project uses is in the file. The export screen says “Checked for Microsoft Project: no problems found”, or lists what Project would refuse or change.",
      "Fixed: every calendar is now written as a base calendar, so tasks on their own calendar (a 6-day or 7-day crew, say) can keep it in Project. All calendars except the project's used to be written as resource calendars with no base calendar. Project only lets a task use a base calendar, so those tasks could open on the project calendar instead.",
      "Fixed: the export now names the project's own calendar. It always named the calendar numbered 1, so a project whose calendar had another number (after an import from Primavera, or after choosing a different project calendar) opened in Project on the wrong one. A schedule with no calendar at all, such as one imported from a spreadsheet, now gets Project's Standard calendar in the file.",
      "For a check in Project itself, there is a small macro to run in Project desktop after opening an export. It lists what Project made of each task: dates, durations, links, calendars, constraints, deadlines, baselines and which tasks Project finds critical. That list is compared with the export, task by task, to find anything Project reads differently. Sample exports of a construction programme, a house build, a programme with 5-, 6- and 7-day crews and a linked sample are kept for the same check.",
    ],
  },
  {
    version: "1.33.0",
    date: "2026-12-06",
    title: "Type a programme straight into the Gantt table",
    highlights: [
      "Click Edit table on the Schedule page and the Gantt's table becomes a grid you type into, as in Microsoft Project: Task name, Duration, Start, Finish and Predecessors. Move with the arrow keys and Tab, start typing to replace a cell, press Enter or F2 to edit it, Enter to save and go down, Escape to cancel. The bars beside the table follow after each save.",
      "Durations are working days on the task's calendar: 5 or 5d, 4h, 2w (5 days a week) or 1mo (20 days). 0 makes a milestone. Dates can be typed as 2027-02-01, 1 Feb 2027 or 1/2/2027 (day first). Changing the start keeps the duration, as in Project.",
      "Predecessors are typed as the table numbers tasks: 1.2, 3SS, 4FS+2d, 5FF-1d or 6FS+4h, separated by commas. A link that would make a loop is refused and says which task is in the way. You can also drag from the dot at the end of a bar to another bar: that task then comes after it.",
      "Add tasks in the row under the table: type a name, Tab to the duration and predecessors, press Enter, and the cursor stays there for the next one. Insert adds a task above the selected row. Alt+Shift+→ indents the selected rows under the task above; Alt+Shift+← outdents them, and the tasks below in the same group become their subtasks, as Project does. Outline numbers follow when automatic WBS numbering is on.",
      "Paste rows copied from Excel or Google Sheets: pasted on a cell, they fill the cells from there down and across; pasted in the new-task row, each line becomes a task (name, duration, start, finish, predecessors). Shift+↓ picks several rows: Ctrl+D fills the first row's cell down, Ctrl+Delete deletes the rows (not summaries), Delete clears predecessors.",
      "Undo and redo: Ctrl+Z undoes a save in the table (a cell, a paste, an indent, a delete) and Ctrl+Y or Ctrl+Shift+Z puts it back. A Redo button sits next to Undo. Undo itself is steadier everywhere it appears (Gantt, task table, board, workload): each press now reverses exactly one change, where before it could sometimes send the same undo to the server more than once.",
      "While a plan is a draft, moving dates no longer asks for a reason: until the project has a baseline, changes in the table, the task drawer and by dragging bars are logged as “Changed before the first baseline”. Once a baseline is saved (or an import brings one), a reason is asked once for each save, as before. New tasks never need one.",
      "Not yet: elapsed durations and lags (ed, eh) are refused with a message until a later release adds them.",
    ],
  },
  {
    version: "1.32.1",
    date: "2026-12-06",
    title: "Smoother Gantt after changes elsewhere",
    highlights: [
      "The Schedule page no longer redraws the whole Gantt when the page refreshes but the schedule has not changed, for example after a change to something else in the project or when the connection comes back. On a 5,000-task programme each of those redraws took a fifth to almost half a second, and scrolling just after one was jerky. Any refresh that does change the schedule still shows it straight away.",
      "With the second screen open, a refresh that leaves the schedule as it was no longer makes the second screen ask the server for the schedule again: the Schedule window tells it that what it shows is still up to date.",
    ],
  },
  {
    version: "1.32.0",
    date: "2026-12-06",
    title: "Correct the critical path when calendars are mixed",
    highlights: [
      "The critical path is now right on projects where tasks work different calendars, such as 5-day, 6-day and 7-day crews. Each task's float is counted in working days on its own calendar, and a link between tasks on different calendars is followed through real dates, as Microsoft Project does: a Monday–Friday task that finishes on Friday lets a 7-day crew start on Saturday, and a Monday–Friday task start on Monday.",
      "Before, every task was counted as if all crews shared one calendar, so the 400th working day of a 5-day crew was treated as the 400th working day of a 7-day crew, which on a long programme can be months apart. Tasks with spare time showed as critical, and some critical ones did not.",
      "The Gantt, the project header and dashboards, the weekly report, formula fields ([Total Slack], [Free Slack] and [Critical]), the dependency graph and the import check now all use the same critical path, so they always show the same critical tasks. On the 5,000-task Orion test programme they used to disagree (4,336 critical tasks on the Gantt, 1,423 in the header, 631 in the import check); all of them now show 1,529.",
      "What to expect: on a project where every task uses the same calendar, nothing changes. On a project with mixed calendars, float and the number of critical tasks will change, usually fewer critical tasks than before. Cancelled and N/A tasks no longer count as critical or hold up other tasks, and a milestone takes no time, as in Microsoft Project.",
      "The dependency graph used to count every day of the week and ignore calendars, constraint dates and deadlines. It now uses the Gantt's critical path, so its critical links match the Schedule page.",
    ],
  },
  {
    version: "1.31.0",
    date: "2026-12-06",
    title: "Schedule planning studio",
    highlights: [
      "The Gantt's second screen is now a planning studio. Click Second screen on the Schedule: the chart opens in its own window with floating planning tools you can drag anywhere or fold away to a small button. Its zoom, row density, link view and baseline choice are kept for that window, apart from the Schedule page's own view.",
      "Find an activity: type a WBS number or part of a name in the studio's search box (press / to jump there). Picking a result opens any folded summary above it, scrolls to it, highlights it for a moment and selects it on both screens.",
      "Zoom any amount, not just Day, Week, Month and Quarter: use the slider, the + and − buttons or keys, or hold Ctrl (⌘ on a Mac) and scroll over the chart to zoom about the mouse. Fit project shows the whole programme, Fit phase shows the selected task's top-level phase, and Fit task zooms in on the selected task (keys 0 and F; T goes to today). The date headings follow the zoom: days, weeks, months or quarters.",
      "Row density: Comfortable, Compact or Dense rows. As you zoom out or pack rows tighter, bars drop their text first (percentages, then labels) so a 30-year programme stays readable. Dates, links and the critical path are exactly the same at every zoom and density.",
      "A programme overview strip runs along the bottom of the second screen: every row of the plan in miniature, critical tasks in red, today marked, and the part you are looking at outlined. Click or drag in it to go anywhere in the plan.",
      "Dependency views, on the second screen and in Show on the Schedule: all links; critical links only; the selected task's own predecessors and successors; the selected task's whole chain; or only links between work packages (you choose the outline level that counts as a work package). Trace the chain upstream (what drives the task), downstream (what it drives) or both. Clean links (presenting) draws thin connectors without labels, glow or motion for meetings and screenshots.",
      "Hovering a connector now says what it means in words, for example “Starts after ‘Excavate’ finishes, plus 2 days”, with both tasks' WBS numbers and names, the link type and lag or lead, and flags for critical, between work packages and interface links.",
      "Baseline comparison on the second screen: show or hide baseline bars, compare against each task's first-set dates or any saved baseline, see how many activities finish later than the baseline, and step through them one by one.",
      "The two windows stay in step. Selecting a task on either screen selects it on the other (turn off Follow on the second screen to look around on your own), and the studio shows whether the Schedule window is open.",
      "Faster on big schedules. Only the rows, bars and links near what you are looking at are drawn, so scrolling, zooming and hovering a 5,000-task import stay smooth; hovering never re-draws the whole chart, and scrolling, zooming and hovering never work the schedule out again.",
      "Less work for the server with two windows open: the second screen opens with the schedule the Schedule window already has instead of working it out again, and when someone saves a change, one window fetches the new schedule and passes it to the other. A window you are not looking at waits until you come back to it before updating. The Schedule page also stops working the schedule out twice for each saved change: it uses the schedule its own refresh brings instead of asking the server again.",
    ],
  },
  {
    version: "1.30.1",
    date: "2026-12-06",
    title: "Faster large schedules",
    highlights: [
      "Every page of a large project opens faster. On a 5,000-task imported programme, working out the project header's schedule variance (how many days ahead of or behind plan the project is) took about 5 seconds on every page of the project; it now takes about 0.01 seconds. The S-curve takes 0.02 seconds instead of 0.3. Every percentage and day count is exactly the same as before.",
      "\"Saving…\" now shows only while something is being saved. Before, the Gantt also showed it while it re-read the plan after a change elsewhere, and that happened every time anyone signed in or out. Re-reading now shows \"Updating…\", and people signing in no longer make open pages reload.",
      "The Gantt draws only the part of the timeline near the screen (the date headings, grid lines, non-working days and the resource load strip) and draws more as you scroll. A 29-year plan used to draw about 20,000 of these at once, plus 13,700 cells in the load strip.",
      "The resource load under the Gantt is sent in a compact form, so a large Schedule page downloads much less: the load for 350 resources over 29 years went from 6.3 MB to 1.1 MB. Nothing it shows changes.",
      "Every page is quicker while a large project is in use: each request no longer rebuilds the links and checklists of every task in every project.",
    ],
  },
  {
    version: "1.30.0",
    date: "2026-12-06",
    title: "Faster scheduling on long programmes",
    highlights: [
      "Long programmes open and recalculate much faster. Counting working days on a calendar (for durations, constraints, deadlines, automatic scheduling, levelling, hours and costs) now takes the same short time however long the project runs, instead of walking it day by day. On a 5,000-task, 29-year test programme, the work the server does to open the Gantt fell from about 7 seconds to about half a second, and rescheduling every task automatically from over a minute to under a fifth of a second.",
      "The critical path is worked out in one pass in each direction through the links, and after an edit only the tasks that edit can reach are worked out again.",
      "Broken-link warnings on the Gantt and in the task panel are kept while nothing they depend on has changed, so opening a task on a large project no longer recalculates the whole schedule.",
      "Every date, float, critical flag, hour and cost is exactly the same as before: each faster calculation is checked against the previous one on thousands of generated schedules, and nothing is left out to save time.",
    ],
  },
  {
    version: "1.27.0",
    date: "2026-12-05",
    title: "Large schedule imports",
    highlights: [
      "Import schedule now takes Microsoft Project files up to 100 MB (it was 8 MB) and up to 50,000 tasks (it was 5,000): .mpp, Project XML, or a .zip with one of them inside. Whoever runs the server can set the size limit anywhere up to 250 MB. Spreadsheets and Primavera files are read whole and stay capped, now at 32 MB.",
      "The file uploads in 4 MB pieces, and the dialog shows how many MB have gone up. A piece that fails on a shaky connection is sent again on its own. The import then runs on the server, and the dialog shows each step as it happens: unpacking the ZIP, converting the .mpp, reading the file, checking the tasks, comparing with the project, and saving \"12,000 of 31,000 records\".",
      "Imports are all or nothing. The whole schedule is saved in one go, so if anything goes wrong, or the server restarts partway, nothing is saved and the project stays as it was. You never get half an import.",
      "Cancel works at every step, including while saving. Cancelling a save puts everything back and nothing is kept. After a cancel during the save, the uploaded file is kept for a while, so trying again does not need another upload.",
      "Large imports take turns. By default one runs at a time on the server, and anyone else importing sees \"Waiting for 1 other import to finish…\" until theirs starts. Clicking Import twice runs it once.",
      "The same file twice: the preview warns when this exact file (matched by content, even if renamed) was already imported into the project, and the app asks before importing it again.",
      "ZIP files are checked before anything is unpacked. A ZIP is refused, with the reason, when it has no Project file or more than one, holds paths that point outside the folder or links, is password protected or split, or would unpack to far more than its size (a \"ZIP bomb\"). Mac extras such as __MACOSX are ignored.",
      "Clearer messages when a file cannot be imported, for example when an .mpp file is too large to convert, the conversion takes too long, or the file has more tasks than allowed.",
      "Measured on a test server (one Project XML each, create a new project): 688 tasks, preview 0.4 s and import 0.7 s; 5,000 tasks (9 MB), 1.2 s and 3.8 s; 10,000 tasks (19 MB), 1.9 s and 7.6 s; 25,000 tasks (47 MB), 4.7 s and 27 s. Server memory stayed under 620 MB for the largest.",
      "Everything else about importing works as before: Compare & match, choosing which changes to bring in, the differences list, replacing a schedule, and the audit log entries.",
    ],
  },
  {
    version: "1.26.0",
    date: "2026-12-05",
    title: "Safe on the internet",
    highlights: [
      "Inviting someone in Settings → Users now emails them a link to choose their own password, instead of giving every new account the same starting password. The link works once and lasts 72 hours. You also see the link with a Copy button, so you can send it yourself if email is not set up.",
      "Send reset link (it replaces Reset password) emails a link for the person to choose a new password, on the same terms. Their old password keeps working until they use it, and using it signs them out on every other device.",
      "Bulk invite sends each person their own link too.",
      "The contract registers download (claims, notices, variations, certificates, securities and extensions of time) now only works for people who can open the project. Before, anyone allowed to export registers could download them for any project, even one they were not on.",
      "For hosted installs, which change nothing on this one: a new customer's empty database never gets the sample people or projects; the first Admin gets a one-time setup link; links in emails use the customer's own web address; sign-ins and the audit log record the real address of the person, not one their browser could make up; and the app refuses to start if it would be on the internet with an unsafe setup.",
    ],
  },
  {
    version: "1.25.0",
    date: "2026-12-05",
    title: "Part-day dates",
    highlights: [
      "Tasks can now start and finish at a time of day, not just on a day. Turn it on in Project settings → Part-day scheduling. It is off until you turn it on, and importing a Microsoft Project XML file that has task times or lags in hours turns it on for that project.",
      "In the task panel, Edit dates has Start time and Finish time boxes and a Duration box: type 4h for four working hours or 1.5d for a day and a half, and the finish is worked out from the calendar's working times. Leave the times empty and the task takes whole working days, as before. The panel shows the times and the duration under Current dates.",
      "Links can wait in hours: set a lag's unit to h on the task's predecessors or successors, for example 4 hours for concrete to set. Link labels show it as FS +4h. Automatic tasks count working hours: a task that finishes at 12:00 followed by a 4 h lag starts the next working morning when the afternoon has only 4 working hours.",
      "The Gantt has an Hours zoom, 16 px an hour, with the hours outside the calendar's shifts shaded (before the day, lunch and after the day). On the Day zoom, bars of tasks with times start and end part-way through their days. A one-day task with times is drawn as a bar, not a milestone. The Start and Finish columns show the times, and the Duration column shows hours, for example 4h.",
      "Hours, costs and over-allocation count only the hours a task works on its first and last day: two 4-hour jobs on the same day are one full day for the crew, not two. Planned % complete counts the hours worked so far today. Resource levelling still works a day at a time, so it does not pull apart two jobs that overlap inside one day when together they fit in the day's hours.",
      "Recurring tasks copy their times to new occurrences, and Recover the finish keeps tasks' times. Baselines stay in whole days, and dragging a bar on the Gantt moves it by whole days and keeps its times.",
      "When you change a calendar's working days or working times, automatic tasks keep their length in working days (or in working hours for tasks with times) and move to match.",
      "Microsoft Project XML: the time of day of starts, finishes and actual dates, and lags in hours, come in with the import; times that are just the start or end of the working day are not stored. Exports write the real times, durations in hours and lags in hours. Schedule backups (.pmtu) keep the times, hour lags and the setting.",
      "Projects without times work exactly as before: the same dates, hours and costs.",
    ],
  },
  {
    version: "1.24.1",
    date: "2026-12-05",
    title: "Housekeeping",
    highlights: [
      "Settings → Audit has a Chain check for Admins. It recomputes the audit log's hash chain and lists every break with its date, what kind it is and why, and counts them by day. It only reads the log; nothing is changed or re-hashed. Today it finds the 276 known breaks from 28 November to 5 December, all explained, and none since.",
      "Microsoft Project XML exports now write every element in the order Microsoft's schema sets out. Before, a task's custom field values came after its baseline, and some other fields were out of order, which Project can refuse or misread.",
      "When the app starts, the \"initialised\" entry for a new kind of record is now written to the audit log once, instead of once for each of the app's workers.",
    ],
  },
  {
    version: "1.24.0",
    date: "2026-12-05",
    title: "Calendar working times",
    highlights: [
      "Calendars can now hold the hours worked on each day, not just which days are worked. On the Schedule, open Resources & calendars and click Working times next to a calendar. Each weekday has its shifts, for example 08:00–12:00 and 13:00–17:00, and you can add or remove shifts per day.",
      "Start from a preset: Office 8–5 with lunch, Site 7–4, Two shifts (06:00–22:00) or 24 hours, then change any day, for example a half-day Friday. The editor shows each day's hours and marks short days.",
      "Night shifts: type 22:00 to 06:00 and the shift is split at midnight, with the hours after midnight on the next day.",
      "Holidays and special days can have their own hours too, for example a half day before a holiday or an early start for a concrete pour.",
      "Hours follow the calendar: a half-day Friday counts 4 hours, not a full day, in a task's hours and crew sizes (the task panel's Resources section), in Task usage and Resource usage, in costs, budgets and cash flow, and in over-allocation and levelling. 36 hours at 100% from a Monday takes Monday to Friday on an 8-hour week with a half-day Friday.",
      "Hours per day for the calendar is kept up to date as the most common working day, so a short day does not lower it.",
      "On the Gantt's Day zoom, short working days are hatched, and hovering the day at the top says how many hours it has, for example \"4 h of 8 h\".",
      "A project without a calendar (for example one imported from a spreadsheet) gets a Set working times button that adds its project calendar, Monday to Friday 8 to 5 with lunch, which is what was assumed before, so no task moves.",
      "Microsoft Project XML: each calendar's working times and the hours on its exceptions come in with the import and go out with the export. Schedule backups (.pmtu) keep them too.",
      "Calendars without working times, including every calendar you have today, work exactly as before: the same dates, hours and costs. Every change to working times is saved in the audit log.",
    ],
  },
  {
    version: "1.23.0",
    date: "2026-12-05",
    title: "Automatic scheduling per task",
    highlights: [
      "Each task is now Manual or Automatic. Manual tasks keep the dates you set, as every task did before. Automatic tasks follow their links, durations, constraints and calendar: when a task before them moves, gets longer or finishes early, they move too, earlier or later, by working days. Nothing changes until you switch tasks to automatic: every task already in a project stays manual.",
      "Switch to automatic: on the Schedule, click Switch to automatic and choose the whole project or the tasks you pick. You see every date that would move and why, and the new finish, on the Gantt as a what-if overlay. Apply saves it; Discard leaves the schedule as it was. Tasks with nothing before them keep their start (as \"Start no earlier than\") unless you untick that.",
      "Every move automatic scheduling makes is saved in the task's date history and the audit log with a plain reason, for example \"Moved 2 working days later: 'Pour slab L2' finishes Thu 10 Dec 2026 (after the dates of 'Pour slab L2' changed)\".",
      "Setting the start of an automatic task by hand keeps it there as \"Start no earlier than\" that date, and the task panel says so. Tasks finished, under way (their actual start), with locked dates or set to manual stay where they are and still drive the tasks after them. Links that go round in a loop are reported and left alone.",
      "Tasks tied to a contract deadline or time bar stay manual unless you choose to include them, and the task panel asks before switching one. Recurring meeting and inspection dates stay manual.",
      "The task panel has a Scheduling field (Manual or Automatic). A manual task whose dates break a link shows a warning on its bar and in the panel; Respect links moves it to where its links allow, with the move in its history. A manual summary task keeps its own dates and shows its tasks' span as a thin bar under it, red when they run past it.",
      "Turn on the Mode column (Show → Columns on the Gantt) to see a pin for manual tasks and a calendar for automatic ones. Once a project has automatic tasks, manual bars have square ends.",
      "Choose whether new tasks in a project start manual or automatic in Project settings, or in the Switch to automatic dialog.",
      "Resource levelling on automatic tasks saves a levelling delay instead of a fixed start, so they still follow their links. Microsoft Project XML: Manual and Leveling Delay come in and go out, and schedule backups (.pmtu) keep them. An automatic task imported with nothing before it keeps the start the file gives it (as \"Start no earlier than\"), so it does not jump to this project's start.",
    ],
  },
  {
    version: "1.22.1",
    date: "2026-12-05",
    title: "Catching up after a dropped connection",
    highlights: [
      "If your connection dropped just as the page was updating, the page could be replaced by the browser's offline page. It now waits and catches up as soon as you are back online.",
    ],
  },
  {
    version: "1.22.0",
    date: "2026-12-05",
    title: "Formula fields and indicators",
    highlights: [
      "Make your own fields in Settings → Custom fields, for tasks or for projects. A field can be typed in (text, number, cost, date, yes/no, or a list of choices) or worked out by a formula. For task fields, choose what summary tasks show: the sum, the largest, the smallest or the average of the tasks under them, or nothing.",
      "Formulas are written the way Microsoft Project writes them, for example IIf([Total Slack] < 0, \"Late\", \"On time\"). They can use task fields such as [Finish], [Total Slack], [% Complete], [Cost], [Work], [Baseline Finish] and [Deadline], your other fields, and functions such as IIf, Switch, Round, Left, InStr, Format, ProjDateDiff and DateAdd. Durations and ProjDateDiff count working days on the project calendar.",
      "The formula box checks the formula as you type and says plainly what is wrong and where. Before you save, it shows what the formula gives on 5 real tasks. Two formulas that would use each other in a loop cannot be saved.",
      "Formulas are worked out each time a page opens, so they always use today's dates and figures; nothing is stored. When a formula cannot work something out for a task, the cell shows #ERROR, and hovering it says why, for example \"Division by zero\".",
      "Graphic indicators: show a coloured icon instead of the value, or as well as it. Rules such as \"less than 0 → red circle\", tried in order, with an \"otherwise\" icon. Choose from coloured circles, flags, arrows, check and cross, and stars; the colours follow your theme, light or dark.",
      "Task fields can be Gantt table columns: open Fields on the Gantt toolbar. Filter tasks by a field (for example only tasks showing the red circle, or only #ERROR), and sort by a field within each summary task, or click the column heading. Saved views keep the field columns, filter and sort.",
      "Fields also show in the task panel (typed-in ones can be edited there), on the project page, as columns on the Projects list (formula fields and fields with indicators), in schedule printing and in generated reports, which count tasks by indicator and list the ones flagged.",
      "Microsoft Project XML: custom fields come in with their names, formulas and summary roll-ups, and their values. A formula that uses something pm-tu does not have, such as DatePart, comes in as a typed-in field with the file's values, and the import summary says what to change. Exports write the fields, formulas and values back.",
      "Every change to a field definition is saved in the audit log.",
    ],
  },
  {
    version: "1.21.0",
    date: "2026-12-05",
    title: "Overtime and Recover the finish",
    highlights: [
      "Plan overtime: in the task panel's resources table, type each person's or crew's overtime hours in the new Overtime column. Overtime is part of the hours, and only regular hours need days, so overtime shortens the task. For example, 80 hours with 16 of them overtime takes 8 working days instead of 10. You see the new finish and the reason before saving, and the change is in the task's date history and the audit log.",
      "Task usage and Resource usage show an Overtime row under each assignment, with its hours and cost by day, week or month. Tick or untick Overtime above the grid to show or hide these rows; they show by themselves when the project has any overtime. Type the overtime total for an assignment in its Overtime row to change it. Hours typed on an assignment row are the day's total, overtime included.",
      "Overtime hours cost the resource's overtime rate in force that day, or 1.5 times its standard rate when no overtime rate is set. Budgets, cash flow, earned value and reports all include it.",
      "Overtime cap: give a resource the most overtime hours it may work in a week (Resources, Edit, Overtime cap). Overtime does not count against how much of the resource is available, but a week over the cap shows as over-allocated in red, in the usage grids, the resource load heatmap and the Resources list, with the reason, for example \"Overtime cap 10 h/week: 14 h planned\".",
      "Recover the finish: on the Schedule, click Recover the finish and say how many working days the finish should come back. It puts overtime on critical tasks, the cheapest extra cost per day first, keeping each resource's weekly cap and a limit per day (4 hours unless you change it). You see each task with the overtime, how many days it saves, its new dates and the added cost in TT$, and the total. Tasks that follow move earlier with it.",
      "The plan shows on the Gantt as a what-if overlay and nothing changes until you Apply. Apply saves each task's new dates and overtime with the reason, in the task's date history and the audit log. Discard leaves the schedule as it was. Tasks already under way or finished, locked dates, milestones, tasks with a set finish date and tasks whose duration comes from their quantity are never changed, and the dialog says which critical tasks could not take overtime and why.",
      "Microsoft Project XML: overtime hours on assignments and tasks come in and go out (Project's overtime work), so they survive a round trip. Schedule backups (.pmtu) keep overtime hours and overtime caps too.",
      "Schedules without overtime keep exactly the same dates, hours and costs as before.",
    ],
  },
  {
    version: "1.20.0",
    date: "2026-12-05",
    title: "Task conversations in real time",
    highlights: [
      "Comments and replies on a task now appear for everyone who has that task open the moment they are posted, usually within a second. Nobody has to refresh the page.",
      "When someone @mentions you or asks you for input, your bell count and pop-up, the Inbox count in the sidebar and Inbox → Needs my input all update straight away.",
      "Answers to input requests, acknowledgements and status pulses show on the task as soon as they are sent, and the person who asked sees the answer on their bell at once.",
      "Reading a notice, answering a request or acknowledging an item clears it from your other open tabs and devices too.",
      "If your connection drops or your computer was asleep, everything you missed shows up as soon as you are back online.",
      "With Animations off (Profile menu → Animations), new comments, notices and Inbox items appear without motion.",
    ],
  },
  {
    version: "1.19.1",
    date: "2026-12-05",
    title: "Deadlines in Needs my input, and adding cost codes fixed",
    highlights: [
      "Needs my input now lists your tasks whose deadline is 5 working days away or less, and tasks whose deadline has passed while they are still open. Each says how the task stands against its deadline, for example \"Finishes 2 working days after its deadline\", and whether the deadline comes from the contract.",
      "Working days are counted on the task's own calendar, so weekends and holidays don't count. Comment on the task straight from the list, or Acknowledge to hide it until the deadline passes or the task's finish moves.",
      "Fixed: on Settings → Cost codes, the Add form now shows only to people who can manage the cost code list (Admins, unless you give the permission to another role). Before, Project Managers saw it too and clicking Add showed an error page. If adding a code is refused or a field is missing, the form now says so.",
    ],
  },
  {
    version: "1.19.0",
    date: "2026-12-05",
    title: "Split tasks",
    highlights: [
      "Pause a task partway through: right-click its bar on the Gantt and choose Split here. The task stops for a working day at that point and the work after it moves later. The bar is drawn in pieces joined by a dotted line, and hovering the gap says why it paused, for example \"Paused 12–14 Jan: Rain\".",
      "Drag a later piece to the right to make the pause longer, or back against the piece before it to join them again. Right-click a gap and choose Join pieces to remove that pause.",
      "In the task panel, the new Split section lists the pieces and pauses. Add a pause (from a date, for a number of working days, with a reason), say why a pause happened, join pieces, or remove all pauses. Every change is saved in the audit log and the task's date history.",
      "Reschedule remaining work: for a task that is behind, the work not done by today becomes a new piece that starts after today, so what is left is planned in the future rather than in the past.",
      "A split task keeps its first start and last finish, and links and the critical path use those dates. Its duration counts only the working days in its pieces. When the task moves, for example because a task before it slipped, all its pieces move together and the pauses keep their length.",
      "No hours fall in a pause: the Task usage and Resource usage grids, cost, cash flow, earned value, the resource load heatmap and reports all leave the pause empty.",
      "Generated reports have a new Paused tasks table: each pause of a split task in the report period, under way, or starting in the next three weeks, with its dates, working days, why it paused, whether levelling made it, and the task's finish. It is in the CSV download too, and the summary mentions pauses coming up.",
      "Resource levelling can now split tasks. Turn on Let levelling split tasks in the Level resources dialog (it is off unless you turn it on). When a resource is busy for part of a task, levelling pauses the task on those days instead of delaying all of it, and says why, for example \"Paused 12–14 Jan: Crane crew on 'Pour slab L2'\". You choose the shortest piece (2 working days unless you change it) and the most pauses per task (2 unless you change it). Levelling never splits work that has already started before today and still respects deadlines. As before, you see the result in the what-if view first and nothing changes until you Apply.",
      "Microsoft Project XML: split tasks come in as split tasks. A stretch inside a task where no resource has any hours becomes a pause, and export writes the pauses back the same way, so splits survive a round trip. The import summary no longer lists splits as not imported.",
      "Schedule backups (.pmtu) keep each task's pieces and the reasons for its pauses. Tasks that are not split show exactly the same dates, hours and costs as before.",
      "Fixed: the Gantt's choices (zoom, columns, which links to show, critical path, baseline, load strip and date window) could go back to their defaults when you reloaded the page. They now stay as you left them.",
    ],
  },
  {
    version: "1.18.0",
    date: "2026-12-05",
    title: "Recurring tasks",
    highlights: [
      "Recurring tasks: on the Schedule, click New recurring task for a meeting, walk or inspection that repeats. Choose daily (every few days, or every working day), weekly on the days you pick, or monthly (a day of the month, or a day like the 2nd Tuesday or the last Friday), how often it repeats, how many working days each one lasts, and when it ends: after a number of times or by a date.",
      "A recurring task is a summary task with one task under it for each occurrence. Each occurrence is a normal task: assign it, start it, comment on it and book hours to it as usual. Pick resources to put on every occurrence.",
      "Dates follow the project calendar. When one falls on a holiday or weekend, it moves to the next working day, or is skipped if you choose, and you see why before saving, for example \"Moved to Fri: Corpus Christi\".",
      "Change the pattern from the summary task's panel (Edit pattern). You see what will happen before anything is saved, for example \"Adds 3, removes 2, keeps 6 (2 finished, 1 started)\". Only future occurrences nobody has touched move or go: started and finished ones, and ones with comments, meeting notes or linked tasks, stay as they are. The change is one entry in the audit log.",
      "A small repeat mark shows recurring tasks and their occurrences on the Gantt and in Tasks. An occurrence's panel says which one it is (\"Occurrence 4 of Site meeting\") and opens the series, and the series lists its occurrences with which are started or done.",
      "Meetings and walks (Site meeting, Safety walk, Toolbox talk and the like) have a Meeting notes button on each occurrence. It opens that occurrence's notes in the notes pane, and starts them the first time.",
      "Microsoft Project XML: a recurring task now comes in as a recurring task with its occurrences, not as one task. Project's files list the occurrences but not the pattern, so the pattern is worked out from their dates; the file's dates are kept. Exports mark the summary as recurring with its occurrences under it, as Project does.",
      "Generated reports have a Recurring tasks table: for each series, its pattern, how many occurrences were due and done in the period, which ones are past their date and not done, and the next one. It can be downloaded as CSV, and the written assessment names recurring tasks with occurrences not done after their date.",
      "Schedule backups (.pmtu) keep recurring tasks: the pattern, the resources and each occurrence's number.",
    ],
  },
  {
    version: "1.17.0",
    date: "2026-12-05",
    title: "Reports catch up with the new features",
    highlights: [
      "Generated reports now include a Deadlines table: tasks planned to finish after their deadline, deadlines in the next three weeks, and deadlines met or missed in the period, in working days on each task's calendar. Contract deadlines are marked \"from contract\". The written assessment names tasks that are late against their deadline.",
      "At-risk tasks in a report say why: the latest status pulse (At risk or Blocked) with its note, who posted it and when, or a late delivery.",
      "New Hours this period table: each resource's planned hours by day (work contours and hours typed in the usage grid included) next to the approved timesheet hours, with planned cost and over-allocated days.",
      "Cost: the budget table has a Schedule cost column, as on the Budget page, and says how much schedule cost sits on codes with no budget line or no code. The cash flow chart's scheduled cost line is named in its title.",
      "Action items written as checklist lines in meeting notes (\"- [ ] Book the crane\") are listed with the meeting action items, with the task each one became and whether it is still open.",
      "Deadlines and Hours this period can be downloaded as CSV, and the budget CSV includes schedule cost.",
      "Reports saved before this version open as they were.",
    ],
  },
  {
    version: "1.16.0",
    date: "2026-12-05",
    title: "Hours by day: usage grids and work contours",
    highlights: [
      "Schedule: a new Gantt / Task usage / Resource usage switch above the chart. Task usage lists each task with its resources under it; Resource usage lists each resource with its tasks. Each cell shows the planned hours and cost for a day, week or month, following the zoom. Days where a resource is over-allocated are shown in red.",
      "Before the status date, cells also show the approved timesheet hours booked to the task (\"a 6\" = 6 actual hours), so planned and actual sit side by side.",
      "Type hours into a cell to change them. A day cell sets that day. A week or month cell spreads the hours over that period's working days, in proportion to what was there. The assignment's work, the task's work and the cost update as you type; Save keeps them, and the task's Activity list records \"Changed hours by day\".",
      "Hours typed after a task's finish move the finish out to that day. You see the new finish, and the tasks that follow, before anything else moves.",
      "Work contours: pick Microsoft Project's shapes for any resource on a task: flat, back loaded, front loaded, double peak, early peak, late peak, bell or turtle. On a fixed-duration task the dates stay and the hours are reshaped, so the busiest days can go above the resource's units (they show in red). On fixed-units and fixed-work tasks the total hours stay and the finish moves out, so no day goes above the units given.",
      "Reset to contour (the arrow next to the shape) clears the hours typed by hand and spreads the work by the contour again.",
      "Export the grid, as shown, to CSV or Excel.",
      "Microsoft Project XML: contours come in and go out with the schedule. Hand-typed hours are exported day by day, and on import only the days that differ from the contour are kept as typed hours.",
      "Budget, cash flow, earned value, the resource load heatmap and levelling all read the same hours by day, so they agree with the grid. Plans with no contours or typed hours show exactly the same figures as before.",
      "Schedule backups (.pmtu) keep contours and typed hours.",
    ],
  },
  {
    version: "1.15.0",
    date: "2026-12-05",
    title: "Task deadlines",
    highlights: [
      "Give a task a deadline in the task panel: the date it should be finished by. Unlike a constraint, a deadline never moves the task. Next to it the panel says in plain words how the finish sits against it, for example \"Finishes 3 working days after its deadline\" or \"Finishes on its deadline\", counting working days on the task's calendar.",
      "The Gantt marks each deadline with a small down arrow: green while the task finishes on or before it, red once the bar finishes after it. Drag a bar past its deadline and the arrow turns red straight away. Hover a bar to see its deadline and how it stands.",
      "Tasks made from a contract deadline work to that deadline's date, shown in the task panel as \"from contract\". To change it, change the contract deadline.",
      "Critical path: a task planned to finish after its deadline now has negative float (hover the bar to see, for example, \"-3d total slack\") and counts as critical, along with the tasks leading up to it, as in Microsoft Project.",
      "New Missed deadline filter under Show, which saved views remember. A Deadline column is available under Show → Columns (off unless you turn it on), and printed schedules show the column and the arrows.",
      "Levelling within float never pushes a task past its deadline. If it would have to, the preview names the task and the deadline instead. When levelling may move the finish date, the preview says which tasks now finish after their deadline.",
      "Microsoft Project XML: deadlines are imported and exported, so they survive a round trip. Re-importing an updated file lists changed deadlines with the other changes, and the import summary no longer says deadlines are not shown.",
      "Schedule backups (.pmtu) keep each task's deadline.",
    ],
  },
  {
    version: "1.14.0",
    date: "2026-12-05",
    title: "Meeting notes and previews",
    highlights: [
      "Meeting notes: on a project's Schedule, Gantt, Tasks or Documents page, click Notes at the right edge to open a notes pane beside what you are working on. Each note has a title, the meeting date, the people who attended (from the project team) and your notes. Drag the pane's edge to make it wider or narrower, close it, or pop it out into its own window and bring it back later.",
      "Write notes in simple Markdown (headings, lists, **bold**, links) and see them formatted as you type: Write, Both or Preview. Notes save on their own a moment after you stop typing. If someone else saved the same note while you were typing, nothing is overwritten: you see their version with yours beside it and can add back what you need.",
      "Turn action items into tasks: write lines like \"- [ ] Book the crane @Sam by Friday\", tick them in the preview (or select some text) and click Convert to task. You see what will be made first. The task takes its title from the line, is assigned to the person you @named if they are on the project, and is due on the date in the line (for example 16/12, 16 Dec, Friday or tomorrow).",
      "A converted line shows a chip with the task's name and status; click it to open the task. In Tasks, the task shows a From notes link that opens the note it came from. Lines already converted are not converted twice.",
      "Preview files: on Documents, PDFs and pictures have a Preview button that shows the file in the notes pane, next to the register. Other kinds of file still download. Files only open for people allowed to see that project's documents.",
      "Meeting notes are part of schedule backups (.pmtu): restoring brings the notes back with their links to the restored tasks. Every change to a note is in the audit log, and other people on the project see your saves in their notes pane straight away.",
      "On a phone the notes pane opens full screen. The pane works in light and dark mode and in every organisation theme, Amber included; with Animations off (Profile menu → Animations) it opens without motion.",
    ],
  },
  {
    version: "1.13.0",
    date: "2026-12-05",
    title: "Handover and presence",
    highlights: [
      "Handover notes: a soft card at the top of every project tab where you can leave a note for whoever picks the project up next, for example \"Hold the slab pour until the vendor confirms receipt\". Each note shows who wrote it and when, and can point to one task: click Link a task and search by name or WBS.",
      "Type @ in a handover note to mention someone on the project. They get a notification that opens the project with the note highlighted.",
      "Mark a note Done when it is dealt with, or Archive it to take it off the card. Done notes stay under the open ones; archived notes sit behind Archived. Both can be undone with Reopen or Restore.",
      "Anyone on the project can read the notes. People who can edit the schedule or the project can add notes and mark them done or archived. Every change is in the audit log, and the card updates for everyone as it happens.",
      "Click the card's title bar to fold it away or open it again. The app remembers your choice for each project, just for you. A dot shows how many notes are new since you last looked; when the card is folded the newest note shows next to the title.",
      "See who else is here: the avatars of people looking at the same project appear in the project header with a small green dot, on every tab including Schedule and the Gantt. Hover over (or tab to) an avatar to see which tab they are on. People drop off the list on their own when they leave the project, or after about half a minute with it in a background tab.",
      "Schedule backups (.pmtu) now include handover notes, with their task, who wrote them and whether they were done or archived. Restoring into the same project does not add notes twice, and notes follow their task to its restored copy.",
      "The card folds and opens smoothly and new avatars ease in. With Animations off (Profile menu → Animations) they appear without motion. The card and avatars suit light, dark and every organisation theme, Amber included.",
    ],
  },
  {
    version: "1.12.0",
    date: "2026-12-05",
    title: "Needs my input",
    highlights: [
      "Request input: in the task panel, ask someone on the project a short question with a deadline. They are told straight away: in the bell, with a pop-up, and by email if they get email for this.",
      "Turn on \"This blocks the task\" to flag a blocker. If you can edit the task, a Blocked status pulse (\"Waiting on Sara: …\") is posted for you, so the at-risk flag, the Gantt and reports agree. The task's status (To do, In progress…) is not changed.",
      "Requests show in the task's Activity list (under Comments) with who asked whom, the deadline, and the answer when it comes. While one is open, the top of the panel says \"Waiting on …\"; click it to jump to the request.",
      "Inbox → Needs my input: one list of what is waiting on you. It shows unread @mentions, questions asked of you (blockers marked), purchase-order approvals your role can decide that are due within three days or overdue, and tasks where the ball is in your court. Overdue items come first, then the rest by deadline.",
      "Quick reply from the list. Answering a question tells the person who asked. Replying to an @mention posts your reply under that comment on the task and tells its author. Replying on a ball-in-court task adds a comment and tells the assignee. Approvals are still decided on the Approvals page.",
      "Acknowledge marks an item as seen without replying. A question shows as Acknowledged, so the person who asked knows you have seen it. An approval comes back if it falls overdue or escalates, and a ball-in-court task comes back when the task changes.",
      "Answering a blocker does not post On track for anyone. The person who asked is reminded to post On track when the task can move again.",
      "The person who asked, or someone who manages tasks, can cancel an open request. The person it was sent to is told.",
      "New Inbox link in the sidebar with a live count of what needs your input. The count turns rose when something is overdue, and it shows on the collapsed sidebar too. The bell in the top bar works as before.",
      "Schedule backups (.pmtu) now include input requests, with people kept by name.",
      "With Animations off (Profile menu → Animations), the count and the list update without motion.",
    ],
  },
  {
    version: "1.11.0",
    date: "2026-12-05",
    title: "Command drawer",
    highlights: [
      "The task panel has one Activity list: comments, date moves (with the reason), status changes, status updates and edits such as priority, assignee or links, newest first. Switch between All, Comments and Changes at the top of the list.",
      "Reply to a comment to keep a conversation together. Replies sit under the comment they answer, and @mentions in a reply notify people the same way a comment does.",
      "Pin as key decision: anyone who can edit the task can pin a comment or reply. Pinned decisions show in a Key decisions strip at the top of the panel; click one to jump to it in the conversation.",
      "Status pulse: post On track, At risk or Blocked with a short note (up to 280 characters). The latest pulse shows as a coloured pill at the top of the panel and in the Activity list. At risk and Blocked turn the task's at-risk flag on and On track turns it off, so the Gantt, reports and the at-risk filter agree with the pulse. The task's status (To do, In progress…) is not changed.",
      "Successors: the task panel now lists the tasks that follow this one, with link type and lag or lead. Add, change or remove them right there. If a successor would now start too early, the panel offers to shift it, as it does for predecessors.",
      "Schedule backups (.pmtu) now include comments, replies, key decisions and status pulses, and keep each task's at-risk flag when restored.",
      "Because a status pulse can now flag a task, the at-risk tag in the task panel and on the Gantt (hover a bar) says why: \"status pulse\", \"blocked (status pulse)\" or \"late delivery\". Reports and project health say \"flagged at risk\" instead of \"at risk from late delivery\".",
      "The \"successors now start too early\" box fits the task panel on narrow screens; dates wrap instead of running off the edge.",
      "Fixed: a comment typed straight after posting another one could be wiped before it was sent. Comments and replies now keep what you type.",
      "Fixed: when someone else changed a task while you were editing it, the \"changed by someone else\" dialog did not appear for people who cannot delete the task. It now appears for everyone.",
      "New items in the Activity list and the pulse pill fade in gently. With Animations off (Profile menu → Animations) they appear without motion.",
    ],
  },
  {
    version: "1.10.0",
    date: "2026-12-05",
    title: "Gantt links",
    highlights: [
      "The Gantt now draws every link between tasks, not only the selected task's. Links rest faintly behind the bars so the plan stays easy to read. Show → Selected only brings back the old way: links appear only for the task you pick.",
      "Links have softly rounded corners and small arrowheads, and join the right ends of the bars for all four kinds: finish to start, start to start, finish to finish and start to finish. Links that leave from a task's start are dashed. A link that points back in time (a lead) takes a short detour so it stays readable.",
      "Hover over a task, or select it, and its whole chain lights up: everything it waits for and everything that waits on it, all the way along. A gentle flow runs along the lit links from each task to the next. With Animations off (Profile menu → Animations) the chain still lights up, it just does not move.",
      "Hover over a link to see what it is, for example \"SS +2d\" (start to start, 2 days' lag), and the names of the two tasks it joins.",
      "Links on the critical path have a soft coral glow that matches the breathing bars, in light and dark mode and in every organisation theme, Amber included.",
      "Links between projects on a master programme stay dotted in the theme colour. Saved views remember All links or Selected only. Printed schedules get the same rounded links, without any movement.",
      "Big schedules stay smooth: only the links near what is on screen are drawn, and scrolling the Gantt with a task open is quicker than before.",
    ],
  },
  {
    version: "1.9.0",
    date: "2026-12-05",
    title: "Soft themes",
    highlights: [
      "A softer look in light and dark mode: a pale grey page, white panels with a light shadow, quieter dividers and slightly rounder corners. Every organisation theme gets it.",
      "Status, health, due and at-risk labels are now rounded pills. On track is sky blue, at risk amber and delayed rose, and the words stay easy to read in both modes.",
      "New organisation theme, Amber (Settings → Organization): a light neutral sidebar with dark text and warm amber buttons and highlights. The six existing themes are unchanged.",
      "Profile menu → Theme now offers Light, Dark or System. System follows your device. If you already picked Light or Dark, that choice is kept.",
      "The task panel slides in from the right when you open a task and slides out when you close it. The Gantt stays visible behind it.",
      "The breathing glow on in-progress Gantt bars is tuned to read well on both the light and the dark page. With Animations off (Profile menu → Animations) the panel and the glow stay still, as before.",
      "Importing: the summary no longer says costs and work are skipped; Microsoft Project costs, rates and work have been kept since 1.7.0.",
    ],
  },
  {
    version: "1.8.1",
    date: "2026-12-05",
    title: "Truer date check when importing a schedule",
    highlights: [
      "Importing a schedule: the check that compares the file's dates with the critical path now counts working days on the file's calendar. A file that Microsoft Project or Primavera scheduled no longer shows nearly every task as \"would move\"; only tasks whose dates really disagree with their links are listed.",
      "In that check, milestones take no time, summary rows are skipped (their links apply to the tasks under them), and work that has already started keeps its real start.",
      "Critical path and float: \"start no earlier than\" and other constraint dates are now counted in working days on projects with a calendar, so constrained tasks show the right float.",
    ],
  },
  {
    version: "1.8.0",
    date: "2026-12-05",
    title: "Saved views and printing the schedule",
    highlights: [
      "Schedule → Views: save how the Gantt looks (filter, columns, zoom, date window, baseline and critical path) and pick it again in one click.",
      "Keep a view to yourself, or share it with the project team. Anyone on the project can pick a shared view; only people who can edit the schedule can change or delete it.",
      "New on the Gantt: choose which table columns to show (Show → Columns), and show only part of the programme with the date window button.",
      "With no view picked, the Gantt still remembers your own settings in this browser, as before. \"My default\" in the Views menu takes you back to them.",
      "Views → Print or save as PDF: the Gantt for any view on A3, A1 or Letter landscape, with a title block on every sheet (company, project, baseline or revision, data date, page x of y), a legend, and the header rows repeated.",
      "Fit to page width squeezes the dates onto one sheet across; turn it off to keep the zoom's scale and print the dates over several sheets.",
      "Saved views are kept in .pmtu backups. Shared views come back for the team; a private view goes back to the person with the same name.",
    ],
  },
  {
    version: "1.7.0",
    date: "2026-12-05",
    title: "Schedule cost, rates and earned value",
    highlights: [
      "Schedule → Resources: give a person or crew a rate table. Add a rate change with the date it starts, and work after that date is costed at the new rate.",
      "The schedule now works out what it costs: hours each day × the rate in force that day, plus any cost per use, plus materials (quantity × unit cost).",
      "Budget: a new Schedule cost column shows, for each cost code, what the schedule will spend and whether that is over or under the budget line.",
      "Open a task to give it a cost code. A resource's own cost code comes first; the task's is used when the resource has none.",
      "A task's own cost is now called Fixed cost. It counts only when no resource on the task carries a cost.",
      "Cash flow shows the scheduled cost curve next to the budget plan, commitments and actual cost.",
      "Earned value: when your latest baseline carries resource cost, planned value follows that cost through time instead of task durations.",
      "Microsoft Project XML files keep costs, standard and overtime rates, cost per use and rate tables when you import and export. Costs from Microsoft Project are now read at the right scale.",
    ],
  },
  {
    version: "1.6.0",
    date: "2026-12-05",
    title: "Level resources, with a preview",
    highlights: [
      "Schedule → Resources → Level resources: when a person or crew is booked for more than they can do, tasks are moved later until everyone fits.",
      "Choose \"Only within float\" to keep the finish date, or let the finish move. You can level the whole programme or just some dates and some resources.",
      "Every move is shown on the Gantt first, with the reason in plain words, for example \"Delayed 3 working days: Crane crew busy on 'Pour slab L2'\". Nothing changes until you press Apply.",
      "Tasks only ever move later, and links and lags are kept. Locked dates, contract deadlines, time-bar tasks and work already under way are never moved.",
      "Time a person is booked on your other projects counts as taken.",
      "Clashes that can't be fixed are listed with the reason, and each applied move is in the task's date history and the audit log.",
    ],
  },
  {
    version: "1.5.0",
    date: "2026-12-05",
    title: "Crews, hours and resources",
    highlights: [
      "Open a task and assign people or crews with a % and hours each. The total hours and crew size add up as you go.",
      "Choose what to keep when something changes: the duration, the crew size or the total hours. You see the new duration and finish date before you save, and later tasks are offered a shift.",
      "Give a task a quantity and a production rate (for example 50 m³ a day) and its duration follows from the crew you assign.",
      "Schedule → Resources: add people, crews, materials and costs, and edit their rate, availability, working days and cost code.",
      "Weekends and holidays no longer show a resource as over-allocated.",
      "Microsoft Project XML files keep each task's work hours and task type when you import and export.",
    ],
  },
  {
    version: "1.4.4",
    date: "2026-12-05",
    title: "Release notes in the app",
    highlights: [
      "This page: see what changed in each version. Open it from the version number at the bottom of the sidebar, or from your profile menu.",
      "A dot on What's new in your profile menu tells you when a new version is out.",
    ],
  },
  {
    version: "1.4.3",
    date: "2026-12-05",
    title: "Animations setting, smoother sidebar and pages",
    highlights: [
      "Profile menu → Animations: Match device, On or Off. If your computer has animations turned off, choose On to see them in the app.",
      "The sidebar eases open and closed; icons stay in place while labels fade.",
      "Pages fade in softly when you move between them. On a project, only the tab content changes.",
      "The sidebar's collapse button is bigger and easier to click (or press Ctrl+[).",
    ],
  },
  {
    version: "1.4.2",
    date: "2026-12-05",
    title: "Soft edges and organisation themes",
    highlights: [
      "Rounded corners and calmer shadows across the app.",
      "Settings → Organization: choose one of six colour themes for your organisation.",
      "Date ranges read naturally, for example 6 Jan – 30 Apr 2026.",
      "One typeface for headings and text.",
    ],
  },
  {
    version: "1.4.1",
    date: "2026-12-05",
    title: "Audit log you can trust",
    highlights: [
      "The audit log's tamper-evident chain now stays intact when many people save at the same time.",
      "Settings → Audit shows a clear chain report, including documented gaps from archived history.",
    ],
  },
  {
    version: "1.4.0",
    date: "2026-12-05",
    title: "Faster, more polished app",
    highlights: [
      "Pages load less code, and the first click after a break is quicker.",
      "Moving a card on the task board shows straight away.",
      "After an update you see a “New version available” notice with a Refresh button.",
      "Loading placeholders shaped like the Schedule, Tasks and Dashboard pages.",
    ],
  },
  {
    version: "1.3.2",
    date: "2026-12-05",
    title: "Sidebar logo",
    highlights: [
      "The EdgeProjects mark sits directly on the sidebar in a lighter violet.",
    ],
  },
  {
    version: "1.3.1",
    date: "2026-12-05",
    title: "Wider, lighter sidebar",
    highlights: [
      "The sidebar is wider and more see-through, and its labels stay readable over pale pages.",
    ],
  },
  {
    version: "1.3.0",
    date: "2026-12-05",
    title: "Now EdgeProjects",
    highlights: [
      "New name and logo across the app, emails and reports.",
      "New sign-in page with a show/hide password button.",
      "The sidebar footer shows the version and who makes the app.",
    ],
  },
  {
    version: "1.2.1",
    date: "2026-12-01",
    title: "Safer imports",
    highlights: [
      "Creating a project and importing a schedule no longer loses work if the server reloads part-way through.",
      "Imports now take up to 5,000 tasks (was 500).",
      "Stopped needless background rewrites of every task.",
    ],
  },
  {
    version: "1.2.0",
    date: "2026-12-01",
    title: "Schedule page upgrade",
    highlights: [
      "Summary tiles filter the Gantt, and At risk also flags tasks due within two weeks that are behind.",
      "Filter chips: My tasks, Critical, Overdue, At risk, Next 2 weeks, and by resource.",
      "A Resources drawer with calendars, capacity and peak load, plus a resource load strip under the Gantt.",
      "Tidier Import/Export, Outline and Show menus; your view settings are remembered.",
    ],
  },
  {
    version: "1.1.1",
    date: "2026-12-01",
    title: "Drag Gantt bar ends",
    highlights: [
      "Drag either end of a Gantt bar to change only the start or only the finish.",
      "Timesheets keep rows you just saved when the page refreshes.",
    ],
  },
  {
    version: "1.1.0",
    date: "2026-12-01",
    title: "First numbered release",
    highlights: [
      "Projects, tasks and the Gantt schedule with critical path, baselines and what-if.",
      "Import and export schedules with Microsoft Project, Primavera P6 and other planning tools.",
      "Procurement, budget, FIDIC contracts, field records, timesheets and reports.",
    ],
  },
];

const SEMVER = /^(\d+)\.(\d+)\.(\d+)$/;

export function parseVersion(v: string): [number, number, number] | null {
  const m = SEMVER.exec(v.trim());
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
}

/** Negative when a < b, 0 when equal, positive when a > b. Unknown sorts lowest. */
export function compareVersions(a: string, b: string): number {
  const pa = parseVersion(a);
  const pb = parseVersion(b);
  if (!pa || !pb) return (pa ? 1 : 0) - (pb ? 1 : 0);
  for (let i = 0; i < 3; i++) {
    if (pa[i] !== pb[i]) return pa[i]! - pb[i]!;
  }
  return 0;
}

/** True when `current` is a release this browser has not opened What's new for. */
export function hasUnseenRelease(current: string, seen: string | null): boolean {
  if (!parseVersion(current)) return false;
  if (!seen) return true;
  return compareVersions(current, seen) > 0;
}

export const SEEN_VERSION_STORAGE_KEY = "pm-tu:seen-version";

export function readSeenVersion(): string | null {
  try {
    return localStorage.getItem(SEEN_VERSION_STORAGE_KEY);
  } catch {
    return null;
  }
}

export function writeSeenVersion(version: string): void {
  try {
    localStorage.setItem(SEEN_VERSION_STORAGE_KEY, version);
  } catch {
    /* private mode / blocked storage: the dot just shows again */
  }
}
