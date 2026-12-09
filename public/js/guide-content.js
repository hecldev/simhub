// The SimHub guide: how to use the main features, written for faculty.
//
// Topics hold articles. Each article has:
//   id        the address (#/guide/<id>), stable: other articles link to it
//   title     sentence case, says what the reader will do or learn
//   summary   one line, shown on cards, search results and under the title
//   audience  'all' | 'edit' (Editors and Admins) | 'admin' (Admins only)
//   view      optional: the app view(s) this explains, for "Help with this page"
//   keywords  extra words people search with that the text may not use
//   related   ids of other articles
//   body      authored HTML. <h2 id> marks a section (the contents list and
//             section links are built from them). Conventions, styled and
//             finished by guide.js:
//               <ol class="g-steps">           numbered steps
//               <div class="g-callout tip|note|caution">   asides
//               <a class="g-goto" href="#/…">  "take me there" link
//               data-for="edit|admin"          shown only to those roles
//
// The text is static and written here, never from user data, so it is safe
// to place as HTML. Keep it in step with the app: when a label changes,
// search this file for it. test-guide.js checks the links and ids.

const GUIDE_TOPICS = [
  {
    id: 'start',
    title: 'Getting started',
    icon: 'fa-compass',
    desc: 'What SimHub is for, signing in, roles and finding your way.',
    articles: [
      {
        id: 'welcome',
        title: 'What SimHub does',
        summary: 'The library, the scenario document and how the pieces fit together.',
        audience: 'all',
        keywords: 'overview introduction about start basics aspih',
        related: ['find-your-way', 'roles', 'glossary'],
        body: `
<p>SimHub keeps your clinical simulation scenarios in one shared, structured library. Each scenario is written once, in an ASPiH-aligned format, and from it you can brief faculty, plan the debrief, keep track of reviews and program the manikin.</p>

<h2 id="how-it-fits">How the pieces fit together</h2>
<ol class="g-steps">
  <li><strong>Programmes</strong> are your teaching tracks, such as <em>Year 5 Undergraduate Medicine</em> or <em>FY1 Induction</em>. Admins can group them into colour-coded <strong>categories</strong>.</li>
  <li>Each programme holds <strong>scenarios</strong>. One scenario can be in several programmes, or in none yet.</li>
  <li>A scenario opens on a one-page <strong>Brief</strong> for faculty. The <strong>Full document</strong> has everything else: outcomes, faculty roles, phases, the Diamond debrief and governance.</li>
  <li>Editors and Admins write scenarios in the <strong>editor</strong>, which works through eight steps and says what each needs.</li>
  <li><strong>Reviews</strong> tracks when each scenario is due for review, and <strong>Insights</strong> shows the library at a glance.</li>
  <li>The <strong>Manikin</strong> tab turns the phases into a Laerdal LLEAP theme you can run.</li>
</ol>

<h2 id="what-it-isnt">What SimHub doesn’t do</h2>
<p>SimHub prepares and documents scenarios. It doesn’t run them live, control a manikin during a session, record video or score learners. It sits alongside your AV system and manikin software rather than replacing them.</p>

<h2 id="your-data">Where your data lives</h2>
<p>Everything stays on the server your organisation runs SimHub on. SimHub doesn’t send scenarios anywhere else. The one exception is an AI assistant an Admin connects with an API key: the scenarios it reads go to that assistant’s provider.</p>

<div class="g-callout tip"><p>New here? The one-minute <button type="button" class="g-inline-btn" data-click="app.replayTour">welcome tour</button> points at each part of the screen. This guide goes into more detail.</p></div>`
      },
      {
        id: 'sign-in',
        title: 'Signing in and keeping your account safe',
        summary: 'Your first sign-in, two-step sign-in, changing your password and staying signed in.',
        audience: 'all',
        keywords: 'login log in password mfa 2fa authenticator recovery codes sign out session timeout locked',
        related: ['roles', 'troubleshooting'],
        body: `
<p>Your SimHub administrator creates your account and gives you a temporary password. There’s no way to sign yourself up.</p>

<h2 id="first-sign-in">Your first sign-in</h2>
<ol class="g-steps">
  <li>Open SimHub and enter your email and the temporary password.</li>
  <li>Choose your own password when asked. Nothing else works until you do, and the temporary one stops working.</li>
  <li>SimHub offers a one-minute welcome tour. Choose <strong>Show me around</strong>, or <strong>Not now</strong> to skip it. You can take it later from the menu under your name.</li>
</ol>
<p>Password managers and pasting both work on the sign-in page.</p>

<h2 id="two-step">Two-step sign-in</h2>
<p>Two-step sign-in asks for a code from an authenticator app (such as Microsoft Authenticator, Google Authenticator or 1Password) as well as your password. Your organisation may require it.</p>
<ol class="g-steps">
  <li>Open the menu under your name, top right, and choose <strong>Two-step sign-in</strong>.</li>
  <li>Scan the QR code with your authenticator app and enter the 6-digit code it shows.</li>
  <li>Save the <strong>recovery codes</strong> somewhere safe. Each works once, if you lose your phone.</li>
</ol>
<p>When you’re low on recovery codes, the same panel offers <strong>Make new recovery codes</strong>. At sign-in, choose <strong>Use a recovery code</strong> if you can’t reach your app.</p>

<h2 id="change-password">Change your password</h2>
<p>Open the menu under your name and choose <strong>Change password</strong>. A long passphrase is best.</p>

<h2 id="staying-signed-in">Staying signed in</h2>
<p>SimHub signs you out after a period without activity (8 hours unless your organisation changed it). Two minutes before that, a notice offers <strong>Stay signed in</strong>. If you’re in the editor, save a draft before stepping away for a long time.</p>
<p>Choose <strong>Sign out</strong> from the menu under your name when you use a shared computer.</p>`
      },
      {
        id: 'roles',
        title: 'Roles: what you can do',
        summary: 'What Read-Only users, Editors and Admins can each see and change.',
        audience: 'all',
        keywords: 'permissions access read-only readonly editor admin administrator allowed cannot edit greyed missing button',
        related: ['users', 'find-your-way'],
        body: `
<p>Everyone has one of three roles. Your role shows under your name in the account menu (your initials at the right of the top bar).</p>

<h2 id="role-table">At a glance</h2>
<div class="table-scroll"><table class="g-table">
  <thead><tr><th scope="col">You can…</th><th scope="col">Read-Only</th><th scope="col">Editor</th><th scope="col">Admin</th></tr></thead>
  <tbody>
    <tr><th scope="row">Browse programmes and read scenarios</th><td>Yes</td><td>Yes</td><td>Yes</td></tr>
    <tr><th scope="row">View attached files, download PDFs, export for LLEAP</th><td>Yes</td><td>Yes</td><td>Yes</td></tr>
    <tr><th scope="row">See the Reviews and Insights pages</th><td>Yes</td><td>Yes</td><td>Yes</td></tr>
    <tr><th scope="row">See drafts</th><td>No</td><td>Their programmes</td><td>All</td></tr>
    <tr><th scope="row">Write and edit scenarios, upload files, record reviews</th><td>No</td><td>In their programmes</td><td>All</td></tr>
    <tr><th scope="row">Create programmes and categories, organise programmes</th><td>No</td><td>No</td><td>Yes</td></tr>
    <tr><th scope="row">Manage users, API keys, backups and the recycle bin</th><td>No</td><td>No</td><td>Yes</td></tr>
    <tr><th scope="row">Import from iRIS</th><td>No</td><td>No</td><td>Yes</td></tr>
  </tbody>
</table></div>

<h2 id="editors">How Editors work</h2>
<p>An Editor can change scenarios only in the programmes an Admin has assigned to them. Everywhere else they read, like a Read-Only user. That suits course leads who look after their own content.</p>
<p>If you’re an Editor and can’t see <strong>Edit scenario</strong> on a scenario, it isn’t in one of your programmes. Ask an Admin to add you to that programme.</p>

<h2 id="change-role">Changing someone’s role</h2>
<p>Only Admins can change roles, on the <strong>Users</strong> page. See <a href="#/guide/users">Add and manage users</a>.</p>`
      },
      {
        id: 'find-your-way',
        title: 'Finding your way around',
        summary: 'The top bar, the home page, search, recently opened scenarios, links and the help button.',
        audience: 'all',
        view: ['dashboard'],
        keywords: 'navigation menu top bar home dashboard tabs recent recently opened jump back in latest needs attention all clear figures bookmark link address back tour help',
        related: ['search', 'programmes-browse', 'shortcuts'],
        body: `
<h2 id="top-bar">The top bar</h2>
<p>The bar along the top is on every page.</p>
<ul>
  <li><strong>Home</strong> is your home page: a greeting, the search, a few figures, the scenarios you opened recently and every programme.</li>
  <li><strong>Library</strong> lists every scenario, including those not yet in a programme. Its <strong>Organiser</strong> button shows every programme side by side with its scenarios.</li>
  <li><strong>Reviews</strong> is the review schedule for the whole library.</li>
  <li><strong>Insights</strong> shows how ready the library is and how the work is going.</li>
  <li><strong>Checklists</strong> holds the questions for the technician and the educator to work through on the day of a session.</li>
  <li><strong>New scenario</strong>, the dark button at the right, appears for the roles that can write scenarios.</li>
  <li>The <strong>?</strong> button opens the guide at the article for the page you’re on.</li>
  <li>On a phone, the pages are in a bar at the foot of the screen: <strong>Home</strong>, <strong>Library</strong>, <strong>Reviews</strong>, <strong>Checklists</strong> and <strong>More</strong> (Insights, the Organiser, the Guide and, for Admins, Users and the recycle bin).</li>
  <li>Your initials open the account menu: <strong>Users</strong> (Admins), <strong>Take the tour</strong>, <strong>Guide</strong>, the <kbd>/</kbd> shortcut setting, your password, two-step sign-in and <strong>Sign out</strong>.</li>
</ul>

<h2 id="search">Search from anywhere on the home page</h2>
<p>The large search box on <strong>Home</strong> finds any scenario or programme. Press <kbd>/</kbd> to jump to it. See <a href="#/guide/search">Search the library</a>.</p>

<h2 id="recent">Recently opened</h2>
<h2 id="attention">Needs your attention</h2>
<p>Beside the search, <strong>Needs your attention</strong> lists what to look at, most urgent first: reviews overdue, reviews due in the next 30 days, scenarios without a valid review date, drafts awaiting sign-off and scenarios not in a programme. Choose a row to open the list it counts. Rows with nothing in them are left out; when there’s nothing to look at it says <strong>All clear</strong>. Under it, four figures: scenarios in the library, how many are ready for use, how many reviews are in date, and the total scenario run time.</p>

<p>Under the figures on the home page, <strong>Jump back in</strong> shows the last four scenarios you opened in this browser, one tap away, each with its code, programme and timings. They’re remembered on this device only. Until you’ve opened a scenario here, the row shows <strong>Latest in the library</strong> instead: the four scenarios written most recently.</p>


<h2 id="addresses">Every page has its own address</h2>
<p>You can bookmark any page or send its address to a colleague: a programme, a scenario (including which tab is open), the editor, a filtered review list. Reloading keeps your place, and your browser’s Back and Forward buttons work as you’d expect.</p>
<p>The <strong>back link</strong> at the top of a scenario returns to wherever you opened it from: a programme, the Organiser or Reviews.</p>

<h2 id="unsaved">Leaving the editor</h2>
<p>If you try to leave the editor with unsaved changes, by any route, SimHub asks first. Nothing is lost by accident.</p>

<a class="g-goto" href="#/">Go to Programmes</a>`
      }
    ]
  },

  {
    id: 'read',
    title: 'Finding and reading scenarios',
    icon: 'fa-book-open',
    desc: 'Browse programmes, search, read the brief and the full document, print, and the checklists for the day.',
    articles: [
      {
        id: 'programmes-browse',
        title: 'Browse programmes and categories',
        summary: 'Open a programme, filter by category and switch between cards and a list.',
        audience: 'all',
        view: ['programme'],
        keywords: 'course curriculum category categories tabs all scenarios library sort cards list layout',
        related: ['search', 'read-scenario', 'programmes-manage'],
        body: `
<h2 id="categories">Categories</h2>
<p>If your Admins have set up categories, such as <em>Undergraduate</em> or <em>Foundation</em>, they appear as tabs above the programmes on the home page, each with its colour and a count. Choose one to see just its programmes, or <strong>All</strong> to see every programme grouped by category. SimHub remembers your choice.</p>

<h2 id="open-programme">Open a programme</h2>
<p>Each programme card shows its name, description, how many scenarios it has, their total run time and session time, and its first few scenarios. Select the card to open it.</p>
<p>A programme’s page lists its scenarios. Use the toolbar to:</p>
<ul>
  <li><strong>Search</strong> the list by title, code or keyword.</li>
  <li><strong>Sort</strong> by title, code, <em>Review due first</em> or <em>Longest run first</em>.</li>
  <li>Switch between <strong>Cards</strong> and <strong>List</strong>. The list is denser and easier to scan; SimHub remembers which you prefer.</li>
</ul>

<h2 id="all-scenarios">All scenarios</h2>
<p>The dashed <strong>All scenarios</strong> row at the end of the programmes opens the whole library, including scenarios that aren’t in any programme yet.</p>

<h2 id="badges">What the badges mean</h2>
<ul>
  <li><span class="badge badge-success">Review current</span>, <span class="badge badge-warning">Review due in 30 days</span> or <span class="badge badge-danger">Review overdue</span> show where a scenario is in its review cycle.</li>
  <li><span class="badge badge-draft">Draft</span> means it isn’t ready for use yet. Read-Only users never see drafts.</li>
  <li><span class="badge badge-neutral">Incomplete</span> means it’s in use but some governance details are missing.</li>
</ul>

<a class="g-goto" href="#/programmes/all">Browse all scenarios</a>`
      },
      {
        id: 'search',
        title: 'Search the library',
        summary: 'Find any scenario or programme by title, code or a word from its summary.',
        audience: 'all',
        keywords: 'find look up filter query keyword code slash shortcut',
        related: ['find-your-way', 'shortcuts'],
        body: `
<h2 id="how">How to search</h2>
<ol class="g-steps">
  <li>On <strong>Home</strong>, type in the large search box, or press <kbd>/</kbd> to jump to it.</li>
  <li>Results appear as you type: <strong>Scenarios</strong> first (the whole library, each scenario once, with the programmes it’s in), then <strong>Programmes</strong>.</li>
  <li>Press <kbd>Enter</kbd> to open the first scenario, or <kbd>↓</kbd> to move into the results.</li>
</ol>
<p>Search looks at titles, codes and summaries. Matching words are highlighted. Select the <strong>×</strong> in the box to clear it.</p>

<h2 id="category-search">Searching within a category</h2>
<p>If a category tab is selected, it narrows the <em>programme</em> results only, and says so. Choose <strong>Search all categories</strong> to widen them. Scenario results always cover the whole library.</p>

<h2 id="other-searches">Other places to search</h2>
<p>A programme’s page, the Organiser, Reviews and Users each have their own search that filters what’s on that page. <kbd>/</kbd> works on each of them too.</p>

<div class="g-callout note"><p>If <kbd>/</kbd> gets in your way, for example with speech input, turn it off in the menu under your name: <strong>Press / to search</strong>.</p></div>`
      },
      {
        id: 'read-scenario',
        title: 'Read a scenario: brief and full document',
        summary: 'The one-page faculty brief, the full document and what each part shows.',
        audience: 'all',
        view: ['scenario-detail'],
        keywords: 'brief briefing faculty sheet document full view contents phases vitals observations trend sbar patient allergies status ready draft incomplete',
        related: ['files', 'pdf', 'lleap-export'],
        body: `
<p>A scenario page has four tabs at the top: <strong>Brief</strong>, <strong>Full document</strong>, <strong>Files</strong> and <strong>Manikin</strong>.</p>

<h2 id="brief">The brief</h2>
<p>The brief is a one-page sheet for faculty, and the tab a scenario opens on. Under the title, the <strong>at a glance</strong> strip gives the scenario run time, debrief, whole session and number of phases. Beside it, the <strong>patient monitor</strong> shows the starting observations, as they’d appear at the bedside. Once you scroll past the title, a bar at the top keeps the patient and their allergies in view. Then it shows:</p>
<ul>
  <li>The <strong>patient</strong>: name, age, sex, weight and the allergy line. A red line lists allergies; a green tick means “no known allergies” was confirmed; grey means nobody has entered them yet.</li>
  <li>A <strong>snapshot</strong> of the scenario: summary, learners, modality and location.</li>
  <li>The <strong>learning outcomes</strong>, technical and non-technical, numbered.</li>
  <li>The <strong>scenario flow</strong>: each phase in order, what starts it, and its key observations, with arrows where they rise or fall from the phase before. With two or more phases, a trend chart of the vital signs follows.</li>
  <li>The <strong>SBAR</strong> handover learners receive.</li>
</ul>

<h2 id="full">The full document</h2>
<p><strong>Full document</strong> shows every section, numbered and grouped like the editor’s steps. A small coloured dot beside each section number shows its group: indigo for overview, blue for outcomes, pink for patient, orange for faculty and setup, green for progression, purple for debrief and grey for governance. Inside each section, labels sit on the left and the details on the right, so you can scan down the labels to find what you need.</p>
<ul>
  <li>Use <strong>On this page</strong> at the side (or the <strong>Contents</strong> menu on smaller screens) to jump to a section or straight to a phase. It highlights where you are as you scroll.</li>
  <li>In <strong>Progression</strong>, select a phase in the scenario flow to jump to it. Each phase opens with its trigger, then the target observations, what the patient says and shows, the expected actions and the cues.</li>
  <li>Hover over the trend chart, or tap it, to see every observation for a phase.</li>
  <li><strong>Back to top</strong> appears once you’ve scrolled.</li>
</ul>
<p>Once you choose Full document yourself, SimHub opens scenarios on it from then on. Choose Brief to switch back.</p>

<h2 id="status">Status and review</h2>
<p>The governance row near the top shows the scenario’s status (<strong>Draft</strong>, <strong>Incomplete</strong> or <strong>Ready for use</strong>) and its review dates, flagged when overdue or due soon. A panel above a draft or incomplete scenario says what’s still needed. See <a href="#/guide/mark-ready">Drafts, review and marking ready</a>.</p>

<h2 id="actions">What you can do from here</h2>
<ul>
  <li><strong>Download PDF</strong> saves the tab you’re looking at.</li>
  <li><strong>Edit scenario</strong> appears if you can change this scenario, and <strong>Move to recycle bin</strong> is at the foot of the <strong>⋯</strong> menu.</li>
  <li>The <strong>⋯</strong> menu holds <strong>Review history</strong>, and for editors <strong>Record review…</strong>, <strong>Change due date…</strong>, <strong>Rename…</strong> and <strong>Copy…</strong>.</li>
</ul>`
      },
      {
        id: 'files',
        title: 'Attached files',
        summary: 'View handouts, ECGs and images, and upload, rename, copy or move them.',
        audience: 'all',
        keywords: 'attachments upload pdf image photo ecg x-ray handout drag drop rename move copy delete download 25 mb',
        related: ['read-scenario', 'lleap-export'],
        body: `
<p>A scenario can carry PDFs and images: handouts, ECGs, X-rays, photos of the set-up. Open the <strong>Files</strong> tab on the scenario to see them; the tab shows how many there are.</p>

<h2 id="view">View a file</h2>
<p>Choose a file in the list to show it beside the list (or below it on smaller screens). Use <kbd>↑</kbd> and <kbd>↓</kbd> to move through the list. The viewer’s title bar can open the file in a new tab or download it.</p>

<h2 id="upload" data-for="edit">Upload files</h2>
<p data-for="edit">If you can edit the scenario, drag files onto the Files panel or use the upload button. PDFs and images up to 25 MB each are accepted. The list updates as each one arrives.</p>

<h2 id="manage" data-for="edit">Rename, copy, move or delete</h2>
<p data-for="edit">Select a file, then use the actions above the viewer:</p>
<ul data-for="edit">
  <li><strong>Rename</strong> changes the name shown in SimHub.</li>
  <li><strong>Copy to…</strong> and <strong>Move to…</strong> send it to another scenario you can edit.</li>
  <li><strong>Delete</strong> removes it after you confirm. This can’t be undone.</li>
</ul>

<div class="g-callout note"><p>Files are included as learner documents when the scenario is exported for LLEAP, and attached to drafts imported from LLEAP or iRIS.</p></div>`
      },
      {
        id: 'pdf',
        title: 'Print or share as a PDF',
        summary: 'Save the brief or the full document as a PDF.',
        audience: 'all',
        keywords: 'print export pdf download share paper copy handout',
        related: ['read-scenario'],
        body: `
<h2 id="save">Save a PDF</h2>
<ol class="g-steps">
  <li>Open the scenario and choose the tab you want: <strong>Brief</strong> for the one-page faculty sheet, or <strong>Full document</strong> for everything.</li>
  <li>Choose <strong>Download PDF</strong>. SimHub saves exactly that view.</li>
</ol>
<p>Download PDF is turned off on the Files and Manikin tabs, which aren’t documents. Download attached files from the Files tab instead.</p>

<div class="g-callout tip"><p>The brief fits on one page, so it’s the one to print for faculty on the day. A draft’s PDF carries the draft notice too, so nobody mistakes it for an approved version.</p></div>`
      },
      {
        id: 'checklists',
        title: 'Use the checklists on the day',
        summary: 'Questions for the technician and the educator to work through before and after a session.',
        audience: 'all',
        view: ['checklists'],
        keywords: 'checklist checklists technician educator pre-brief prebrief set up setup day session start end sim man av room defib moulage plant earpiece faculty prompts questions print',
        related: ['pdf', 'read-scenario'],
        body: `
<p><strong>Checklists</strong> in the top bar holds the questions to work through on the day of a simulation session: one checklist for the <strong>technician</strong> and one for the <strong>educator</strong> leading the pre-brief meeting with faculty.</p>

<h2 id="reading">Reading a checklist</h2>
<ol class="g-steps">
  <li>Open <strong>Checklists</strong> and choose <strong>Technician</strong> or <strong>Educator</strong>. The number beside each name is how many questions it has.</li>
  <li>The questions are grouped by when they apply, such as <em>Before the first scenario</em> or <em>At the end of the day</em>, and numbered straight through.</li>
  <li>Where a question covers several things, they’re listed underneath it. For example, <em>Is everything in the AV room working?</em> lists the cameras, microphone, telephone and earpieces.</li>
</ol>
<p>The checklists are prompts to talk through together. There’s nothing to tick, and nothing is recorded about the session.</p>

<div class="g-callout tip"><p>Open the page on a tablet in the sim or debrief room: the questions are sized to read at arm’s length. Each checklist has its own address, so you can bookmark the one you use.</p></div>

<h2 id="print">Print a paper copy</h2>
<p>Choose <strong>Print</strong>. Every checklist prints on its own A4 page, without the rest of SimHub around it.</p>

<h2 id="edit" data-for="admin">Change the questions</h2>
<p>Admins can reword, reorder, add and remove questions, and everyone sees the change straight away.</p>
<ol class="g-steps">
  <li>On <strong>Checklists</strong>, choose <strong>Edit</strong>. Use the tabs to pick the checklist to change.</li>
  <li>Type over a question, or put its sub-points one per line underneath. Leave the sub-points empty if it doesn’t need any.</li>
  <li>Use the arrows to move a question or a section up or down. A question moved past the end of its section goes into the next one.</li>
  <li><strong>Add question</strong> adds one to that section. <strong>Add section</strong> starts a new group, such as <em>At the end of each scenario</em>. <strong>New checklist</strong> adds another checklist alongside the two.</li>
  <li>Choose <strong>Save changes</strong>. The page shows who last edited the checklists and when.</li>
</ol>
<p>Write each item as a question someone can answer out loud, such as <em>Are the candidate microphones working?</em>, rather than a heading.</p>
<div class="g-callout note"><p><strong>Restore original wording</strong> puts back the checklists SimHub started with. If someone else saved a change while you were editing, SimHub won’t overwrite it: reload the page and make your change again.</p></div>

<a class="g-goto" href="#/checklists">Go to Checklists</a>`
      }
    ]
  },

  {
    id: 'write',
    title: 'Writing scenarios',
    icon: 'fa-pen-to-square',
    desc: 'The editor’s eight steps, from overview to governance, and marking a scenario ready.',
    audience: 'edit',
    articles: [
      {
        id: 'new-scenario',
        title: 'Start a new scenario',
        summary: 'Start blank, from the standard structure, or from a copy of another scenario.',
        audience: 'edit',
        view: ['scenario-form-new'],
        keywords: 'create new add write blank template standard structure copy duplicate',
        related: ['editor-basics', 'mark-ready', 'lleap-import'],
        body: `
<p>Admins can start a scenario anywhere. Editors can start one once an Admin has assigned them a programme.</p>

<h2 id="start">Choose how to start</h2>
<p>Choose <strong>New scenario</strong> in the top bar. The first step starts with a line, <strong>Start from</strong>, where you pick one of three starting points:</p>
<ul>
  <li><strong>Blank</strong>: typical timings (10 min prebrief, 15 min run, 30 min debrief) and nothing else.</li>
  <li><strong>Standard structure</strong>: three empty phases, a prebrief checklist, the Diamond debrief questions and two faculty roles. No clinical content. A good choice for most new scenarios.</li>
  <li><strong>Copy a scenario…</strong>: everything from an existing scenario, with <code>-COPY</code> added to the code and “(copy)” to the title. Dates, sign-off, ASPiH reviews and files aren’t copied, because the copy needs its own.</li>
</ul>

<h2 id="first-save">Save early</h2>
<p>Only the title and code are needed to save. Choose <strong>Save draft</strong> at any time; a draft is kept out of programmes and hidden from Read-Only users until you mark it ready.</p>

<h2 id="other-ways">Other ways to add scenarios</h2>
<ul>
  <li><a href="#/guide/lleap-import">Import LLEAP themes</a> you already have.</li>
  <li><a href="#/guide/iris-import">Import from iRIS</a> (Admins).</li>
  <li><a href="#/guide/api-ai">Draft with an AI assistant</a> through an API key.</li>
</ul>

<a class="g-goto" href="#/scenarios/new" data-for="edit">Start a new scenario</a>`
      },
      {
        id: 'editor-basics',
        title: 'Getting around the editor',
        summary: 'The eight steps, what each status means, saving, and fixing problems.',
        audience: 'edit',
        view: ['scenario-form'],
        keywords: 'editor wizard steps sidebar save draft required needed to mark ready needed for use left complete progress errors validation unsaved previous next',
        related: ['new-scenario', 'mark-ready', 'timing'],
        body: `
<p>The editor splits a scenario into eight steps, listed in the sidebar. Work through them in order, or jump to any step.</p>

<h2 id="steps">The eight steps</h2>
<ol class="g-steps">
  <li><strong>Overview &amp; timing</strong> (required): title, code, summary, learners, modality, location and session timing.</li>
  <li><strong>Learning outcomes</strong>: technical and non-technical.</li>
  <li><strong>Patient &amp; SBAR</strong>: the simulated patient and the handover.</li>
  <li><strong>Faculty &amp; setup</strong>: roles, scripts, equipment, medication and the room.</li>
  <li><strong>Progression</strong>: the phases, with observations and expected actions.</li>
  <li><strong>Prebrief &amp; debrief</strong>: how learners are prepared, and the Diamond debrief plan.</li>
  <li><strong>Governance &amp; standards</strong> (required): version, review dates, sign-off, ASPiH standards and references.</li>
  <li><strong>Review scenario</strong>: what’s left, and a preview of the faculty brief.</li>
</ol>

<h2 id="status">Reading the sidebar</h2>
<p>The sidebar opens with a bar showing how many of the seven sections are complete. Each step shows a short status in words and an icon:</p>
<ul>
  <li><strong>✓ Complete</strong>: everything it needs is there.</li>
  <li><strong>! N left</strong> on a required step: details still needed before the scenario can be marked ready.</li>
  <li><strong>◐ N left</strong>: started, with N things still to add.</li>
  <li><strong>○ Not started</strong>, or <strong>Optional</strong> for a step you can leave.</li>
  <li><strong>⚠ N to fix</strong>: something entered can’t be saved as it is.</li>
</ul>
<p>Each step opens with a short purpose and <strong>Complete when it has</strong> chips. Select a chip to jump to that field.</p>

<h2 id="labels">Field labels</h2>
<ul>
  <li><strong>needed to mark ready</strong> after a label means the scenario can’t be marked ready without it. (The title and code are also needed to save a draft; saving without them says so.)</li>
  <li>Everything else is optional, but makes the scenario more useful.</li>
</ul>

<h2 id="saving">Saving</h2>
<p>The footer shows where you are: <em>Not saved yet</em>, <em>Unsaved changes</em> or <em>Draft saved at 14:05</em>.</p>
<ul>
  <li><strong>Save draft</strong> (or <strong>Save changes</strong> for a scenario in use) saves and keeps you in the editor.</li>
  <li><strong>Previous</strong> and <strong>Next</strong> move between steps and name the step they go to.</li>
  <li><strong>Close</strong> or <strong>Cancel</strong> leaves. If there are unsaved changes, SimHub asks first.</li>
</ul>

<h2 id="problems">Fixing problems</h2>
<p>If something can’t be saved, a red summary at the top lists every problem as a link. SimHub opens the step with the first one and puts you in its field. The reason is written under the field, and it clears as soon as you edit it. Nothing you typed is lost.</p>

<div class="g-callout tip"><p>On a narrow screen the sidebar folds behind a button such as <strong>Step 3 of 8 · Patient &amp; SBAR</strong>. Select it to see every step.</p></div>`
      },
      {
        id: 'timing',
        title: 'Overview and session timing',
        summary: 'Describe the scenario and set prebrief, run and debrief times.',
        audience: 'edit',
        keywords: 'overview title code summary learners modality location duration minutes prebrief debrief run time total session extra time setup transitions breaks',
        related: ['editor-basics', 'debrief'],
        body: `
<h2 id="overview">The overview</h2>
<p>The first step says what the scenario is and who it’s for: <strong>title</strong>, <strong>scenario code</strong>, a short <strong>summary</strong>, <strong>target learners</strong>, <strong>modality</strong> (for example high-fidelity manikin) and <strong>location</strong>.</p>
<p>The summary appears on cards and in search, so make its first sentence count.</p>

<h2 id="session-timing">Session timing</h2>
<p>A session is <strong>Prebrief + Scenario run + Debrief + Setup and breaks</strong>. Enter the parts in minutes and SimHub adds up the <strong>Total session</strong>, with a bar showing each part’s share. Leave <strong>Setup and breaks</strong> at 0 if the session needs no extra time; otherwise SimHub states it (“Includes 5 min for setup, transitions or breaks”).</p>
<p>An older scenario saved with a total shorter than its parts, or with no total, keeps what was saved until you change a timing. SimHub says so and offers <strong>Use N min</strong> to set the total from the parts.</p>

<h2 id="where-shown">Where timings show</h2>
<p>Everywhere a duration appears, it says which it is: “15 min run · 60 min session” on cards and lists, and “Scenario run time”, “Debrief” and “Whole session, incl. prebrief” in the document. Programme totals count each scenario once.</p>`
      },
      {
        id: 'outcomes-patient',
        title: 'Learning outcomes, patient and SBAR',
        summary: 'Write outcomes, describe the patient and record allergies properly.',
        audience: 'edit',
        keywords: 'objectives learning outcomes technical non-technical human factors crm curriculum mapping patient demographics age weight allergies nka no known allergies sbar handover situation background assessment recommendation',
        related: ['faculty-setup', 'phases'],
        body: `
<h2 id="outcomes">Learning outcomes</h2>
<p>Add at least one <strong>technical</strong> outcome (clinical knowledge and skills) and one <strong>non-technical</strong> outcome (teamwork, communication, situational awareness). Each can carry a <strong>curriculum mapping</strong>, such as <em>MBChB Y5 Acute Care</em>.</p>
<p>Write outcomes as what learners should be able to do: “Recognises hypoxia and starts high-flow oxygen”, not “Hypoxia”.</p>

<h2 id="patient">The patient</h2>
<p>Enter the patient’s name, age, sex, weight, identifier, presenting complaint and background. These fill the patient card at the top of the brief.</p>

<h2 id="allergies">Allergies</h2>
<p>Allergies are a safety detail, so SimHub never assumes them:</p>
<ul>
  <li>List any allergies and they show in red on the brief.</li>
  <li>If the patient has none, tick <strong>No known allergies (confirmed)</strong>. The brief then shows a green tick.</li>
  <li>If you leave both blank, the brief says “Allergies: not entered”. A blank is never read as “none”.</li>
</ul>

<h2 id="sbar">SBAR handover</h2>
<p>Write the handover learners receive as <strong>Situation</strong>, <strong>Background</strong>, <strong>Assessment</strong> and <strong>Recommendation</strong>. It appears on the brief exactly as you write it, so it can be read aloud.</p>`
      },
      {
        id: 'faculty-setup',
        title: 'Faculty, roles and setup',
        summary: 'Facilitator and simulated-participant roles, scripts, equipment and the room.',
        audience: 'edit',
        keywords: 'faculty facilitator simulated participant sp actor confederate script role equipment medication drugs checklist environment room setup location moulage',
        related: ['outcomes-patient', 'phases'],
        body: `
<h2 id="roles">Faculty and simulated participants</h2>
<p>Add a row for each <strong>facilitator</strong> (for example the operator or the debrief lead) and each <strong>simulated participant</strong> (a relative, a nurse, a consultant on the phone). Give simulated participants a short <strong>script</strong>: who they are, what they know and what they say if asked.</p>

<h2 id="equipment">Equipment and medication</h2>
<p>List the equipment and medication the room needs. These become checklists in the document and, when exported, the equipment list in LLEAP.</p>

<h2 id="environment">Environment</h2>
<p>Describe the <strong>location or setting at the start</strong>, how the room is laid out and anything the set-up team needs to prepare, such as moulage or props.</p>

<h2 id="tips">Making lists</h2>
<p>Lists start empty with a dashed <strong>Add …</strong> button. Each row has its own labels, and you can remove a row with its delete button.</p>`
      },
      {
        id: 'phases',
        title: 'Build the phases',
        summary: 'Add phases, set target observations, expected actions and rescue prompts.',
        audience: 'edit',
        keywords: 'phases progression states stages baseline deterioration resolution trigger observations vitals heart rate bp spo2 respiratory temperature investigations expected actions rescue prompts cues reorder duplicate delete undo',
        related: ['manikin-program', 'outcomes-patient', 'debrief'],
        body: `
<p>A scenario runs as a series of <strong>phases</strong>: for example <em>Baseline</em>, <em>Deterioration</em> and <em>Resolution</em>. Each phase is also a patient state for the manikin.</p>

<h2 id="add">Add phases</h2>
<ul>
  <li>For a new scenario, choose <strong>Start with Baseline, Deterioration and Resolution</strong>, or <strong>Add a phase</strong>.</li>
  <li>Later, use the dashed <strong>Add phase</strong> tile at the end of the phase tabs, or <strong>Add another phase</strong> at the foot of the last one.</li>
</ul>

<h2 id="one-at-a-time">One phase at a time</h2>
<p>The editor shows one phase at a time. The tabs above it show each phase’s number, duration, name and observations; select a tab, or use the arrow keys, to switch. <strong>Previous phase</strong> and <strong>Next phase</strong> at the foot of each phase do the same.</p>

<h2 id="contents">What goes in a phase</h2>
<ol class="g-steps">
  <li><strong>Name, duration and entry trigger</strong>: what moves the scenario into this phase, such as “5 minutes in, or when oxygen is started”.</li>
  <li><strong>Patient</strong>: six target observations (heart rate, blood pressure, respiratory rate, SpO₂, temperature and GCS) and how the patient presents.</li>
  <li><strong>Learners</strong>: investigation results given to learners, expected actions (who does what) and rescue prompts (“If no oxygen by 5 minutes, the nurse asks…”).</li>
  <li><strong>Manikin</strong>: settings for the simulator, folded away until you need them. See <a href="#/guide/manikin-program">Program the manikin</a>.</li>
</ol>

<h2 id="arrange">Reorder, duplicate or delete</h2>
<p>The buttons in each phase’s header move it earlier or later, duplicate it (the copy opens, named “(copy)”) or delete it. Deleting happens at once and offers <strong>Undo</strong>.</p>

<div class="g-callout tip"><p>Observations typed once in the Patient section also drive the manikin, so you never enter heart rate or blood pressure twice.</p></div>`
      },
      {
        id: 'debrief',
        title: 'Prebrief and the Diamond debrief',
        summary: 'Prepare learners, then plan a debrief with the Diamond structure.',
        audience: 'edit',
        keywords: 'prebrief briefing psychological safety debrief diamond description transition analysis application take-home messages questions pearls',
        related: ['timing', 'phases'],
        body: `
<h2 id="prebrief">Prebrief</h2>
<p>Name the <strong>prebrief lead</strong> and list what the prebrief covers: introductions, the fiction contract, how the manikin works, psychological safety. The Standard structure starts you with a checklist.</p>

<h2 id="diamond">The Diamond debrief</h2>
<p>SimHub plans debriefs with the Diamond structure (Jaye, Thomas &amp; Reedy, 2015). It separates <em>what happened</em> from <em>why it happened</em>, then explores technical and non-technical skills before applying the learning to practice.</p>
<ol class="g-steps">
  <li><strong>Description</strong>: a question that invites learners to say what happened, without judging it yet.</li>
  <li><strong>Transition</strong>: a question that acknowledges how it felt, and moves into analysis.</li>
  <li><strong>Analysis</strong>: points to explore, split into <em>technical skills</em> and <em>non-technical skills</em>.</li>
  <li><strong>Application</strong>: a question about what learners will do differently in practice, and the take-home messages.</li>
</ol>

<h2 id="timing">Debrief timing</h2>
<p>Each stage can have a duration. SimHub adds them up as you type (“Description 3 + transition 3 + application 4 = 10 min”) and says how much of the debrief that leaves for analysis.</p>`
      },
      {
        id: 'governance',
        title: 'Governance and ASPiH standards',
        summary: 'Version, review dates, sign-off and reviewing each ASPiH standard.',
        audience: 'edit',
        keywords: 'governance version review date last reviewed next review due authors sign-off clinical reviewer educational reviewer aspih standards met needs work not applicable evidence references real case version history',
        related: ['mark-ready', 'record-review', 'versions'],
        body: `
<p><strong>Governance &amp; standards</strong> is one of the two steps a scenario must complete before it can be marked ready.</p>

<h2 id="details">What it needs</h2>
<ul>
  <li><strong>Version</strong>, such as 1.0.</li>
  <li><strong>Review dates</strong>: when it was last reviewed and when the next review is due. Scenarios due within 90 days are flagged across SimHub.</li>
  <li><strong>Author(s)</strong>.</li>
  <li><strong>Clinical sign-off</strong> and <strong>educational sign-off</strong>: who checked it.</li>
  <li><strong>Every ASPiH standard reviewed</strong> (see below).</li>
</ul>
<p>You can also note if the scenario is based on a real case, and add references.</p>

<h2 id="aspih">Reviewing the ASPiH standards</h2>
<p>Each standard has four choices: <strong>Not reviewed</strong> (the default), <strong>Met</strong>, <strong>Needs work</strong> or <strong>Not applicable</strong>, and a box for evidence or notes with a prompt for that standard. A summary by the heading keeps count (“3 of 8 reviewed · 2 met · 1 needs work”).</p>
<p>Every standard needs an answer, but it doesn’t have to be Met. An honest “Needs work” with a note is more useful than a tick.</p>

<h2 id="versions">Changing the version</h2>
<p>When you change the version number and save, SimHub keeps a read-only copy of the version before. See <a href="#/guide/versions">Versions</a>.</p>

<div class="g-callout note"><p>Reviews recorded from the Reviews page update these dates for you and add to the scenario’s review history. See <a href="#/guide/record-review">Record a review</a>.</p></div>`
      },
      {
        id: 'mark-ready',
        title: 'Drafts, review and marking ready',
        summary: 'What Draft, Incomplete and Ready for use mean, and how to approve a scenario.',
        audience: 'edit',
        keywords: 'draft ready for use incomplete approve publish status review step readiness mark ready hidden read-only missing details',
        related: ['governance', 'editor-basics', 'api-ai'],
        body: `
<h2 id="statuses">The three statuses</h2>
<div class="table-scroll"><table class="g-table">
  <thead><tr><th scope="col">Status</th><th scope="col">What it means</th><th scope="col">Who sees it</th></tr></thead>
  <tbody>
    <tr><th scope="row"><span class="badge badge-draft">Draft</span></th><td>Being written, imported or drafted by an AI assistant. Not in any programme yet.</td><td>Editors of its programme and Admins</td></tr>
    <tr><th scope="row"><span class="badge badge-neutral">Incomplete</span></th><td>In use, but governance details are missing. Older scenarios show this until their details are added.</td><td>Everyone</td></tr>
    <tr><th scope="row"><span class="badge badge-success">Ready for use</span></th><td>Every required detail is there.</td><td>Everyone</td></tr>
  </tbody>
</table></div>

<h2 id="review-step">The Review step</h2>
<p>The editor’s last step, <strong>Review scenario</strong>, brings everything together:</p>
<ul>
  <li>A <strong>readiness</strong> card listing anything still missing, grouped by step, each a link to its field.</li>
  <li>Each step’s status with <strong>Edit</strong>, plus timing and ASPiH summaries.</li>
  <li>A <strong>preview of the faculty brief</strong>, exactly as faculty will see it.</li>
</ul>

<h2 id="mark-ready">Mark it ready</h2>
<ol class="g-steps">
  <li>Choose <strong>Review and mark ready</strong> in the editor’s header, or go to the Review step.</li>
  <li>Fill in anything the readiness card lists. <strong>Mark ready for use</strong> stays unavailable until then.</li>
  <li>Choose <strong>Mark ready for use</strong> and confirm. The scenario joins its programme and Read-Only users can see it.</li>
</ol>

<h2 id="approve">Approving an imported or AI draft</h2>
<p>Drafts made by an AI assistant, a script or an import show a notice saying where they came from. Read the clinical content carefully, then choose <strong>Approve for use</strong> on the scenario page (or <strong>Complete in editor</strong> if details are missing).</p>

<h2 id="dashboard-drafts">Finding drafts</h2>
<p>Drafts you can edit are listed on the home page under <strong>Drafts</strong>, newest first, each saying what it still needs. Select <strong>Open</strong> to pick one up.</p>`
      }
    ]
  },

  {
    id: 'manikin',
    title: 'Manikin and LLEAP',
    icon: 'fa-heart-pulse',
    desc: 'Program each phase for the simulator and export or import Laerdal LLEAP themes.',
    articles: [
      {
        id: 'manikin-program',
        title: 'Program the manikin for each phase',
        summary: 'Choose the simulator and set rhythms, airway, sounds and more per phase.',
        audience: 'edit',
        keywords: 'manikin simulator simman 3g essential als simjunior simbaby simnewb simmom mamaanne laerdal rhythm ecg etco2 airway lungs pupils sounds bleeding values change trend operator notes unchanged carry over',
        related: ['phases', 'lleap-export', 'versions'],
        body: `
<p>Each phase is also a patient state for the manikin. You set it up in the editor’s <strong>Progression</strong> step.</p>

<h2 id="simulator">Choose the simulator</h2>
<p>Pick the model from the <strong>Simulator</strong> list beside the phases, using LLEAP’s names: SimMan 3G, 3G Mystic, 3G Trauma, Essential, Essential Bleeding, SimMan ALS, SimJunior, SimBaby, SimNewB, SimMom or MamaAnne. Only the settings that model supports are shown.</p>

<h2 id="from-observations">What comes from the observations</h2>
<p>Heart rate, respiratory rate, SpO₂, blood pressure and temperature come from the phase’s target observations. You enter them once. The Manikin panel says what they’ll set, or what can’t be used (“BP ‘low’ isn’t a reading the manikin can use”).</p>

<h2 id="panel">The Manikin panel</h2>
<p>In each phase, open <strong>Manikin</strong> (it opens in every phase at once). Then set:</p>
<ul>
  <li><strong>Heart rhythm</strong> and <strong>EtCO₂</strong>.</li>
  <li><strong>Values change</strong>: immediately, or over 30 seconds to 15 minutes.</li>
  <li><strong>More settings</strong>, grouped as Heart, Breathing, Airway, Eyes and neurology, Bleeding, sweat and secretions, Sounds, Temperature and Invasive monitoring.</li>
  <li><strong>Operator notes</strong> for whoever runs the manikin.</li>
</ul>

<h2 id="unchanged">“Unchanged” carries over</h2>
<p>Every setting starts as <strong>Unchanged</strong>, which keeps the value from the phase before. So each phase is a complete state, and the operator can jump straight to any phase.</p>

<h2 id="checks">Checks as you go</h2>
<p>Values are checked the way LLEAP checks them, including limits that depend on the rhythm. For example, complete heart block allows 10–50 bpm, and in VF the heart rate is set to 0. Number fields show the allowed range. A phase tab shows a warning icon when something needs fixing.</p>

<div class="g-callout note"><p>If you switch to a simulator that lacks a setting you’ve used, the value stays visible with a note such as “Not on SimMan ALS”, so nothing disappears silently.</p></div>`
      },
      {
        id: 'lleap-export',
        title: 'Export to Laerdal LLEAP',
        summary: 'Check a scenario on the Manikin tab and export a .thx theme, or a whole programme.',
        audience: 'all',
        keywords: 'export lleap thx theme laerdal manikin tab zip bundle programme library manifest download manual mode',
        related: ['manikin-program', 'versions', 'lleap-import'],
        body: `
<h2 id="manikin-tab">The Manikin tab</h2>
<p>Open a scenario and choose the <strong>Manikin</strong> tab. It shows the target simulator, a table of every setting against every phase, and an <strong>export check</strong>:</p>
<ul>
  <li>Red: <strong>N things to fix before this can be exported</strong>, each in plain words.</li>
  <li>Amber: <strong>Check before running</strong>, for things that will export but deserve a look.</li>
  <li>Green: <strong>Ready to export</strong>.</li>
</ul>
<p>In the table, a value carried from an earlier phase is grey, a value SimHub fills in says why (“set by rhythm”), and a problem says <strong>Fix in editor</strong>. Editors can choose <strong>Edit phases</strong> to go straight there.</p>

<h2 id="export-one">Export one scenario</h2>
<ol class="g-steps">
  <li>Fix anything listed in red.</li>
  <li>Choose <strong>Export for LLEAP</strong>. SimHub downloads a theme file named <code>&lt;code&gt; - &lt;title&gt;.thx</code>.</li>
  <li>Put it in LLEAP’s themes folder and open it in Manual mode. A newer export replaces the old one because the name is the same.</li>
</ol>
<p>The theme has one frame per phase (the first starts the manikin from its defaults), plus the patient and learner brief, objectives, equipment and the scenario’s PDFs and images as learner documents.</p>

<h2 id="export-many">Export many at once</h2>
<ul>
  <li>On a programme’s page, <strong>Export for LLEAP</strong> exports every scenario in it. From <strong>All scenarios</strong>, it exports the whole library.</li>
  <li>On <strong>Reviews</strong>, select scenarios and export just those.</li>
</ul>
<p>You get one ZIP of themes with a <code>manifest.csv</code> listing each file and its version, and anything skipped with the reason.</p>`
      },
      {
        id: 'versions',
        title: 'Versions: compare and export earlier ones',
        summary: 'Every version change keeps a copy you can compare and re-export.',
        audience: 'all',
        keywords: 'version history previous earlier older compare diff rollback export old version',
        related: ['governance', 'lleap-export'],
        body: `
<h2 id="how-kept">How versions are kept</h2>
<p>When an editor changes a scenario’s version number (in <strong>Governance &amp; standards</strong>) and saves, SimHub keeps a read-only copy of the version before it, with who replaced it and when.</p>

<h2 id="see">See and compare versions</h2>
<p>On the scenario’s <strong>Manikin</strong> tab, the <strong>Versions</strong> card lists the current version first, then each earlier one.</p>
<ul>
  <li><strong>Compare with current</strong> shows a before-and-after table of manikin settings for each phase.</li>
  <li><strong>Export</strong> downloads that version as a LLEAP theme, for when you need to run exactly what you ran before.</li>
</ul>`
      },
      {
        id: 'lleap-import',
        title: 'Import LLEAP themes',
        summary: 'Turn existing .thx files into draft scenarios ready for review.',
        audience: 'edit',
        keywords: 'import lleap thx scx theme laerdal migrate existing convert',
        related: ['lleap-export', 'mark-ready', 'iris-import'],
        body: `
<p>Already have scenarios as LLEAP themes, including ones made with iRIS? Import them rather than retyping.</p>

<h2 id="steps">Import themes</h2>
<ol class="g-steps">
  <li>Open the programme the scenarios belong to and choose <strong>Import LLEAP themes</strong>.</li>
  <li>Choose one or more <code>.thx</code> files and the programme (Admins can choose none).</li>
  <li>Each theme becomes a <strong>draft</strong>: patient, learner brief, objectives, equipment, phases with their observations and manikin settings, and the learner documents as attached files.</li>
  <li>Open each draft, complete it and mark it ready. See <a href="#/guide/mark-ready">Drafts, review and marking ready</a>.</li>
</ol>

<div class="g-callout note"><p>Settings SimHub doesn’t support yet are listed in the draft rather than dropped silently, so you can check them. Theme files can be up to 200 MB.</p></div>`
      }
    ]
  },

  {
    id: 'organise',
    title: 'Programmes and the Organiser',
    icon: 'fa-table-columns',
    desc: 'Create programmes and categories, and move scenarios between them.',
    articles: [
      {
        id: 'programmes-manage',
        title: 'Create and edit programmes',
        summary: 'Add a programme, describe it, put it in a category and give editors access.',
        audience: 'admin',
        keywords: 'new programme create course track edit rename delete description category',
        related: ['categories', 'organiser', 'users'],
        body: `
<h2 id="create">Create a programme</h2>
<ol class="g-steps">
  <li>Choose <strong>New programme</strong> on the home page or the Organiser.</li>
  <li>Give it a name and a one-line description, and choose a category if you use them.</li>
  <li>Add scenarios to it in the <a href="#/guide/organiser">Organiser</a>.</li>
</ol>

<h2 id="edit">Edit or delete</h2>
<p>Use the <strong>⋯</strong> button at the top right of a programme’s card (<strong>Edit programme</strong>, <strong>Delete programme</strong>), or <strong>Edit programme</strong> on its page.</p>
<p>Deleting a programme never deletes its scenarios. Any that aren’t in another programme appear under <em>Not in a programme</em>.</p>

<h2 id="access">Give Editors access</h2>
<p>Editors can change scenarios only in programmes assigned to them. Assign programmes to an Editor on the <strong>Users</strong> page. See <a href="#/guide/users">Add and manage users</a>.</p>`
      },
      {
        id: 'categories',
        title: 'Group programmes into categories',
        summary: 'Colour-coded categories such as Undergraduate, Foundation or Nursing.',
        audience: 'admin',
        keywords: 'category categories group colour color tab rename reorder delete manage',
        related: ['programmes-manage', 'programmes-browse'],
        body: `
<p>Categories group programmes into tabs on the home page, for example <em>Undergraduate</em>, <em>Foundation</em> and <em>Nursing &amp; Midwifery</em>.</p>

<h2 id="add">Add a category</h2>
<ol class="g-steps">
  <li>On the home page, choose <strong>New category</strong> at the end of the category tabs.</li>
  <li>Name it and pick one of eight colours.</li>
  <li>Put programmes in it from each programme’s <strong>Edit programme</strong> form.</li>
</ol>

<h2 id="manage">Rename, recolour, reorder or delete</h2>
<p>Choose <strong>Manage categories</strong> beside the tabs. Deleting a category never deletes its programmes; they become uncategorised.</p>

<div class="g-callout note"><p>A category’s colour is only a marker; its name is always shown too, so nobody has to rely on colour.</p></div>`
      },
      {
        id: 'organiser',
        title: 'The Organiser: board and matrix',
        summary: 'See every programme at once; move, copy and reorder scenarios between them.',
        audience: 'all',
        view: ['planner'],
        keywords: 'organiser organizer planner board matrix drag drop move copy alt option reorder remove add to programme duplicate undo checkbox overlap',
        related: ['programmes-manage', 'shortcuts'],
        body: `
<p>The <strong>Organiser</strong> shows the whole curriculum at once. Open it from <strong>Library</strong> in the top bar. Everyone can look; only Admins can change it.</p>
<p>Under the title, a row of figures sums up the library: how many scenarios and programmes there are, how many scenarios are shared by more than one programme, and how many are <strong>not in a programme</strong>. Choose that last one (<strong>Show only these</strong>) to see just those scenarios, on the board or the matrix; choose it again to show everything.</p>

<h2 id="board">Board view</h2>
<p>Each programme is a lane of scenario cards. The first lane, <strong>Not in a programme</strong>, holds scenarios that aren’t in any yet. It stays pinned at the left while you scroll sideways, so you can drag from it to any programme. Each lane is headed by the programme’s category, its name and its totals. Each card shows its code, run time and title, and, if it’s shared, which other programmes it’s also in. Pointing at a shared card outlines the same scenario in the other lanes: it’s one scenario, not separate copies.</p>
<p>When there are more programmes than fit, the toolbar says which you’re seeing (“Showing 1–4 of 7 programmes”) and the <strong>‹ ›</strong> buttons page through them.</p>

<h2 id="drag" data-for="admin">Move and copy by dragging</h2>
<ul data-for="admin">
  <li><strong>Drag</strong> a card to another lane to move it.</li>
  <li>Hold <kbd>Alt</kbd> (<kbd>⌥ Option</kbd> on a Mac) while dragging to <strong>copy</strong> it, so it’s in both programmes.</li>
  <li>Drop it on <strong>Not in a programme</strong> to remove it from its programme.</li>
  <li>Drag within a lane to reorder.</li>
</ul>
<p data-for="admin">The drop target says exactly what will happen (“Move here from Year 5”, “Copy here, keeping it in Year 5”, “Drop to remove it from Year 5”). A programme that already holds the scenario refuses the drop and says “Already in this programme”. Every change saves at once and offers <strong>Undo</strong>.</p>

<h2 id="menu" data-for="admin">Without dragging</h2>
<p data-for="admin">Every card has a <strong>⋯</strong> menu with <strong>Move up</strong>, <strong>Move down</strong>, <strong>Move to…</strong>, <strong>Copy to…</strong>, <strong>Duplicate</strong> and <strong>Remove from programme</strong>. Tick several cards in one lane to act on them together: a bar at the foot of the screen offers Move to…, Copy to… and Remove, and <kbd>Esc</kbd> or <strong>×</strong> clears the selection. In <strong>Move to…</strong> and <strong>Copy to…</strong>, programmes that already hold the scenario can’t be chosen, and the button names where it’s going.</p>

<h2 id="copy-vs-duplicate">Copy or duplicate?</h2>
<ul>
  <li><strong>Copy</strong> shares one scenario between programmes. Edit it once and every programme sees the change.</li>
  <li><strong>Duplicate</strong> makes an independent scenario, attached files included, that you can change separately.</li>
</ul>

<h2 id="matrix">Matrix view</h2>
<p>Choose <strong>Matrix</strong> to see scenarios down the side and programmes across the top. A filled cell means the scenario is in that programme, so overlaps are obvious. Each column is headed by its category, name and scenario count, and the heading lights up as you move along its column. The last column says how many programmes each scenario is in, with <strong>Not in any</strong> flagged. Admins tick or clear a cell to add or remove.</p>

<a class="g-goto" href="#/organiser">Open the Organiser</a>`
      }
    ]
  },

  {
    id: 'review',
    title: 'Reviews and Insights',
    icon: 'fa-calendar-check',
    desc: 'Keep scenarios in date, record reviews, rename in bulk and see the library at a glance.',
    articles: [
      {
        id: 'reviews-schedule',
        title: 'The review schedule',
        summary: 'See what’s overdue or due soon, filter the list and export it.',
        audience: 'all',
        view: ['reviews'],
        keywords: 'reviews schedule overdue due soon current no valid date filter programme reviewer sort csv export last reviewed written',
        related: ['record-review', 'bulk-rename-copy', 'insights'],
        body: `
<p><strong>Reviews</strong> lists every scenario with when it was written, when it was last reviewed and by whom, and when it’s next due.</p>

<h2 id="figures">The figures are filters</h2>
<p>The row of figures at the top (<strong>All</strong>, <strong>Overdue</strong>, <strong>Due within 30 days</strong>, <strong>Due in 31–90 days</strong>, <strong>No valid date</strong> and <strong>Current</strong>) each filter the list. Select one to see just those scenarios.</p>

<h2 id="table">Reading the table</h2>
<ul>
  <li>Overdue rows have a red tint, and rows due within 90 days an amber tint. The chip in the last column says which in words.</li>
  <li>Select a column heading to sort by it. Missing dates sort first, so they aren’t forgotten.</li>
  <li>Use the search, <strong>programme</strong> and <strong>reviewer</strong> filters to narrow the list.</li>
</ul>

<h2 id="act" data-for="edit">Acting on scenarios</h2>
<p data-for="edit">Each row’s <strong>⋯</strong> menu records a review, changes the due date, renames, copies or shows the review history. Tick rows to act on several at once. See <a href="#/guide/record-review">Record a review</a> and <a href="#/guide/bulk-rename-copy">Rename and copy in bulk</a>.</p>

<h2 id="export">Export</h2>
<p><strong>Export CSV</strong> saves the schedule as a spreadsheet, for a governance meeting or report.</p>

<div class="g-callout tip"><p>The filtered list has its own address. Bookmark “Overdue in Year 5” and it opens that way every time.</p></div>

<a class="g-goto" href="#/reviews">Open Reviews</a>`
      },
      {
        id: 'record-review',
        title: 'Record a review or move a due date',
        summary: 'Log a review for one scenario or many, and keep a full review history.',
        audience: 'edit',
        keywords: 'record review reviewed outcome cycle 6 months 1 year 2 years 3 years next due change due date postpone extend reason history timeline bulk several',
        related: ['reviews-schedule', 'governance'],
        body: `
<h2 id="record">Record a review</h2>
<ol class="g-steps">
  <li>On <strong>Reviews</strong>, open a row’s <strong>⋯</strong> menu and choose <strong>Record review…</strong>. Or tick several rows and use the bar that appears. You can also use the <strong>⋯</strong> menu on a scenario’s page.</li>
  <li>Enter the date, the reviewer’s name and role, and the outcome.</li>
  <li>Choose when the next review is due: 6 months, 1, 2 or 3 years, or a specific date. SimHub shows the resulting date.</li>
  <li>Add notes if useful, and save.</li>
</ol>

<h2 id="due-date">Change a due date</h2>
<p>Choose <strong>Change due date…</strong>, pick a new date (or one of the quick choices from 1 month to 1 year) and give a reason. The reason is kept in the history.</p>

<h2 id="history">Review history</h2>
<p><strong>Review history</strong> shows when the scenario was written, last reviewed and next due, then a timeline of every review and every moved date, newest first, with who recorded it. It also appears in the full document.</p>

<h2 id="many">Working on many at once</h2>
<p>When you tick rows, the bar says how many are selected. If filters hide some of them, it says so (“3 hidden by filters”) and <strong>View selected</strong> lets you check or remove them. Every bulk dialog lists the scenarios it will change before you confirm.</p>`
      },
      {
        id: 'bulk-rename-copy',
        title: 'Rename and copy in bulk',
        summary: 'Find and replace, add a prefix or suffix, or copy scenarios to another programme.',
        audience: 'edit',
        keywords: 'rename bulk find replace prefix suffix code title copy duplicate preview undo',
        related: ['reviews-schedule', 'organiser'],
        body: `
<h2 id="rename">Rename</h2>
<ol class="g-steps">
  <li>On <strong>Reviews</strong>, tick the scenarios, then choose <strong>Rename</strong> in the bar (or <strong>Rename…</strong> from one row’s <strong>⋯</strong> menu).</li>
  <li>Choose the field (title or code) and the method: <strong>find and replace</strong>, <strong>prefix</strong>, <strong>suffix</strong>, or one by one.</li>
  <li>Check the <strong>Preview</strong>: each old name struck through beside the new one, with any problem underneath, such as a code that’s already taken.</li>
  <li>Confirm. The button says how many will change. <strong>Undo</strong> is offered afterwards.</li>
</ol>

<h2 id="copy">Copy</h2>
<p>Choose <strong>Copy…</strong> to make independent copies. Give each a title and code (or a suffix for several), choose the programme, and decide whether to:</p>
<ul>
  <li>copy the attached files too, and</li>
  <li><strong>review the copy in its own right</strong>, starting its review dates afresh.</li>
</ul>`
      },
      {
        id: 'insights',
        title: 'Insights: the library at a glance',
        summary: 'Readiness, review horizon, ASPiH coverage, session shape and who’s doing the work.',
        audience: 'all',
        view: ['insights'],
        keywords: 'insights dashboard statistics stats charts readiness pulse activity aspih coverage completeness modality people authors reviewers hours',
        related: ['reviews-schedule', 'governance'],
        body: `
<p><strong>Insights</strong> answers “how is the library doing?” for everything, or for one programme. Choose a programme from the list at the top right to narrow every figure.</p>

<h2 id="figures">The figures</h2>
<p>Scenarios, the share ready for use, the share with reviews in date, hours of teaching and the number of changes in the last 12 months.</p>

<h2 id="pulse">The library pulse</h2>
<p>A year of work (scenarios written, reviews and new versions) drawn as a heart trace, one beat per active week. Point at it, or select it and use <kbd>←</kbd> <kbd>→</kbd> <kbd>Home</kbd> <kbd>End</kbd>, to read any week. <strong>Activity by month</strong> holds the same numbers as a table.</p>

<h2 id="panels">The panels</h2>
<ul>
  <li><strong>Readiness</strong>: Ready, Incomplete and Draft, and the details most often missing.</li>
  <li><strong>Review horizon</strong>: overdue and undated reviews, then the next 12 months. It links to Reviews filtered the same way.</li>
  <li><strong>ASPiH standards</strong>: Met, Needs work, Not applicable and Not reviewed for each standard.</li>
  <li><strong>Session shape</strong>: typical session length and how it splits between prebrief, scenario and debrief.</li>
  <li><strong>Section completeness</strong>: how complete each editor step is across the library.</li>
  <li><strong>Modality</strong>, <strong>Programmes</strong> and <strong>People</strong> (authors and reviewers).</li>
</ul>

<a class="g-goto" href="#/insights">Open Insights</a>`
      }
    ]
  },

  {
    id: 'admin',
    title: 'Administration',
    icon: 'fa-user-shield',
    desc: 'Users and access, AI drafting, iRIS import, backups and the audit log.',
    audience: 'admin',
    articles: [
      {
        id: 'users',
        title: 'Add and manage users',
        summary: 'Add accounts one at a time or in bulk, set roles and assign programmes.',
        audience: 'admin',
        view: ['admin-users'],
        keywords: 'users accounts add user bulk add create role editor read-only admin programme access allocate password reset temporary provisional disable enable delete export csv stale',
        related: ['roles', 'programmes-manage', 'backup'],
        body: `
<p>Open <strong>Users</strong> from the account menu: choose your initials at the right of the top bar.</p>

<h2 id="add">Add a user</h2>
<ol class="g-steps">
  <li>On <strong>Users</strong>, choose <strong>Add user</strong>.</li>
  <li>Enter their email and full name, a password and their role.</li>
  <li>For an <strong>Editor</strong>, tick the programmes they can edit.</li>
  <li>Give them the password securely. It’s provisional: they must choose their own at first sign-in.</li>
</ol>

<h2 id="bulk-add">Add many at once</h2>
<p>Choose <strong>Bulk add</strong> and enter one account per line as <code>email, name, role</code>. The role is optional and defaults to Read-Only. SimHub makes a temporary password for each and shows them once, so copy them before closing.</p>

<h2 id="manage">Change, disable or delete</h2>
<ul>
  <li>Use a row’s actions to change someone’s role, programmes or password.</li>
  <li>Tick several users to <strong>Apply role</strong>, <strong>Disable</strong>, <strong>Enable</strong> or <strong>Delete</strong> them together.</li>
  <li>Disabling stops someone signing in but keeps their account, which suits staff on leave.</li>
</ul>
<p>Accounts that haven’t signed in for 90 days, or ever, are flagged so you can tidy up. <strong>Export CSV</strong> saves the list.</p>

<a class="g-goto" href="#/users" data-for="admin">Open Users</a>`
      },
      {
        id: 'api-ai',
        title: 'API keys and drafting with AI',
        summary: 'Let an AI assistant or a script draft scenarios, safely, as drafts for review.',
        audience: 'admin',
        keywords: 'api key token mcp claude ai assistant artificial intelligence script automation draft generate',
        related: ['mark-ready', 'users', 'welcome'],
        body: `
<p>An API key lets a script or an AI assistant (such as Claude, through SimHub’s MCP server) work with the library as a particular user.</p>

<h2 id="create">Create a key</h2>
<ol class="g-steps">
  <li>On <strong>Users</strong>, under <strong>API keys</strong>, choose <strong>New API key</strong>.</li>
  <li>Name it after what will use it, and choose the user it acts as.</li>
  <li>Copy the key, and the ready-made settings, from the dialog. <strong>The key is shown only once.</strong></li>
</ol>

<h2 id="safety">What a key can do</h2>
<ul>
  <li>Read, create and update scenarios, within the permissions of the user it acts as.</li>
  <li>Never delete anything.</li>
  <li>Everything it creates is checked against the template and arrives as a <strong>draft</strong>, hidden from Read-Only users and out of programmes until a clinician reviews it and chooses <strong>Approve for use</strong>.</li>
</ul>
<p>Each key’s last use is shown. Revoke a key as soon as it’s no longer needed.</p>

<div class="g-callout caution"><p>Scenarios an AI assistant reads are sent to that assistant’s provider. Check this fits your organisation’s information governance before connecting one.</p></div>`
      },
      {
        id: 'iris-import',
        title: 'Import from iRIS',
        summary: 'Migrate iRIS briefing PDFs into SimHub as drafts, checking each before import.',
        audience: 'admin',
        view: ['iris-import'],
        keywords: 'iris import migrate pdf technical briefing convert drafts',
        related: ['lleap-import', 'mark-ready'],
        body: `
<p>If your scenarios were written in iRIS, import its <em>All / Technical Briefing</em> PDFs instead of retyping them. The PDFs are read in your browser; nothing leaves your server.</p>

<h2 id="steps">Import</h2>
<ol class="g-steps">
  <li>On the home page, choose <strong>Import from iRIS</strong> under the search (or use the button on a programme’s page).</li>
  <li>Drop any number of PDFs on the drop zone, or select it to choose files.</li>
  <li>Check each row: what was read (title, patient, learners, phases and readings), and under <strong>Details</strong>, anything to check. Edit the code if needed.</li>
  <li>Choose a programme for each row, or one for all with <strong>Apply to all</strong>.</li>
  <li>Choose <strong>Import N scenarios as drafts</strong>.</li>
</ol>
<p>Each draft carries the original PDF as an attached file. Complete and approve it as usual.</p>

<div class="g-callout note"><p>Each file is independent: one that can’t be read never stops the rest. Possible duplicates are flagged before import, and anything SimHub couldn’t place is listed in the row’s notes.</p></div>

<a class="g-goto" href="#/import" data-for="admin">Open Import from iRIS</a>`
      },
      {
        id: 'backup',
        title: 'Backups, the recycle bin and the audit log',
        summary: 'Export and restore the library, recover deleted scenarios and check the audit trail.',
        audience: 'admin',
        view: ['recycle-bin'],
        keywords: 'backup restore export library import backup json recycle bin deleted restore erase permanently audit log integrity security',
        related: ['users', 'troubleshooting'],
        body: `
<h2 id="export">Export the library</h2>
<p>On the home page, open the <strong>⋯</strong> library tools and choose <strong>Export library</strong>. SimHub downloads a complete backup file. Keep it somewhere safe, away from the server.</p>

<h2 id="import">Restore a backup</h2>
<p>Choose <strong>Import backup</strong> from the same menu and pick a backup file. Your server administrator also has command-line backups and a restore drill; see <code>docs/backup-and-recovery.md</code>.</p>

<h2 id="recycle">The recycle bin</h2>
<p>Deleted scenarios go to the <strong>Recycle bin</strong> (in the same <strong>⋯</strong> menu), not straight away. From there you can <strong>Restore</strong> one, or <strong>Erase</strong> it for good. Erasing can’t be undone.</p>

<h2 id="audit">The audit log</h2>
<p>At the foot of <strong>Users</strong>, the <strong>Audit log</strong> records sign-ins, account and permission changes, API keys, exports and deletions. Filter by kind of event or outcome. Entries can’t be edited from SimHub, and <strong>Check integrity</strong> confirms nobody has changed them on disk.</p>

<a class="g-goto" href="#/recycle-bin" data-for="admin">Open the recycle bin</a>`
      }
    ]
  },

  {
    id: 'reference',
    title: 'Help and reference',
    icon: 'fa-life-ring',
    desc: 'Keyboard shortcuts, accessibility, a glossary, answers to common problems and the version you’re using.',
    articles: [
      {
        id: 'shortcuts',
        title: 'Keyboard shortcuts and accessibility',
        summary: 'Every shortcut, and how SimHub works with a keyboard and screen readers.',
        audience: 'all',
        keywords: 'keyboard shortcuts keys accessibility a11y screen reader tab focus slash escape arrow wcag zoom speech',
        related: ['search', 'find-your-way'],
        body: `
<h2 id="keys">Shortcuts</h2>
<div class="table-scroll"><table class="g-table">
  <thead><tr><th scope="col">Keys</th><th scope="col">Where</th><th scope="col">What it does</th></tr></thead>
  <tbody>
    <tr><td><kbd>/</kbd></td><td>Home, programmes, Organiser, Reviews</td><td>Jump to the search box</td></tr>
    <tr><td><kbd>↓</kbd> then <kbd>Enter</kbd></td><td>In a search box</td><td>Move into the results, or open the first</td></tr>
    <tr><td><kbd>Esc</kbd></td><td>Menus, dialogs, the tour, tooltips</td><td>Close it and return to where you were</td></tr>
    <tr><td><kbd>←</kbd> <kbd>→</kbd> <kbd>Home</kbd> <kbd>End</kbd></td><td>Tabs, phase tabs, the library pulse</td><td>Move between items</td></tr>
    <tr><td><kbd>↑</kbd> <kbd>↓</kbd></td><td>Menus, the file list</td><td>Move the selection</td></tr>
    <tr><td><kbd>Alt</kbd> / <kbd>⌥</kbd> while dragging</td><td>Organiser board</td><td>Copy instead of move</td></tr>
  </tbody>
</table></div>
<p>The <kbd>/</kbd> shortcut can be turned off in the menu under your name, for example if you use speech input.</p>

<h2 id="keyboard">Using SimHub with a keyboard</h2>
<ul>
  <li><strong>Skip to main content</strong> is the first thing <kbd>Tab</kbd> reaches on every page.</li>
  <li>Everything you can click is a real button or link, with a visible focus ring.</li>
  <li>Dialogs keep focus inside until closed, then return it to what opened them.</li>
  <li>Everything you can drag has a menu alternative (<strong>Move to…</strong>, <strong>Copy to…</strong>).</li>
</ul>

<h2 id="reading">Reading and seeing</h2>
<ul>
  <li>Colour never carries meaning alone: statuses always say what they are in words and with an icon.</li>
  <li>Charts state their numbers beside the bars, and the library pulse has a table.</li>
  <li>Pages work when zoomed and on screens as narrow as a phone, without scrolling sideways.</li>
  <li>If you’ve asked your device to reduce motion, SimHub turns its animations off.</li>
</ul>

<h2 id="time">No time pressure</h2>
<p>Messages with an action, such as <strong>Undo</strong>, stay until you use or dismiss them. Before an idle session ends, SimHub gives two minutes’ notice with <strong>Stay signed in</strong>.</p>`
      },
      {
        id: 'glossary',
        title: 'Glossary',
        summary: 'Plain definitions of the terms used in SimHub.',
        audience: 'all',
        keywords: 'glossary definitions terms meaning words dictionary',
        related: ['welcome', 'mark-ready'],
        body: `
<h2 id="terms">Terms</h2>
<dl class="g-glossary">
  <dt>ASPiH</dt><dd>The Association for Simulated Practice in Healthcare, whose standards SimHub’s template follows. Each scenario reviews itself against each standard.</dd>
  <dt>Brief</dt><dd>The one-page faculty sheet a scenario opens on: timings at a glance, patient, snapshot, learning outcomes, observations and SBAR.</dd>
  <dt>Category</dt><dd>A colour-coded group of programmes, such as Undergraduate. Set up by Admins.</dd>
  <dt>Diamond debrief</dt><dd>A debrief structure with four stages: description, transition, analysis and application (Jaye, Thomas &amp; Reedy, 2015).</dd>
  <dt>Draft</dt><dd>A scenario that isn’t ready for use. Kept out of programmes and hidden from Read-Only users.</dd>
  <dt>Incomplete</dt><dd>A scenario in use that’s missing governance details.</dd>
  <dt>LLEAP</dt><dd>Laerdal’s software for running its manikins. SimHub exports and imports its themes.</dd>
  <dt>MCP</dt><dd>Model Context Protocol: how an AI assistant connects to SimHub, using an API key.</dd>
  <dt>Phase</dt><dd>One stage of a scenario, such as Baseline or Deterioration, with its own observations and manikin state.</dd>
  <dt>Programme</dt><dd>A teaching track, such as a year group or induction, holding a set of scenarios.</dd>
  <dt>Ready for use</dt><dd>A scenario with every required detail, visible to everyone.</dd>
  <dt>Rescue prompt</dt><dd>A cue faculty give if learners don’t take an expected action in time.</dd>
  <dt>SBAR</dt><dd>Situation, Background, Assessment, Recommendation: the structured handover learners receive.</dd>
  <dt>Scenario code</dt><dd>A short unique identifier, such as <code>UG5-PE-01</code>, shown in monospace throughout.</dd>
  <dt>Theme (.thx)</dt><dd>A LLEAP scenario file. SimHub makes one per scenario, with a frame per phase.</dd>
</dl>`
      },
      {
        id: 'troubleshooting',
        title: 'Troubleshooting and common questions',
        summary: 'Quick answers when something isn’t where you expect it.',
        audience: 'all',
        keywords: 'help problem issue faq question cannot can’t missing not working error forgot password locked out where is',
        related: ['roles', 'sign-in', 'mark-ready'],
        body: `
<h2 id="cant-edit">I can’t see the Edit button</h2>
<p>You’re either Read-Only, or an Editor and the scenario isn’t in one of your programmes. Ask an Admin to assign you the programme. See <a href="#/guide/roles">Roles</a>.</p>

<h2 id="missing-scenario">A scenario is missing from its programme</h2>
<p>Drafts stay out of programmes until they’re marked ready, and Read-Only users never see them. Check the home page’s <strong>Drafts</strong> list, or search the whole library. It may also have been deleted: Admins can check the recycle bin.</p>

<h2 id="cant-mark-ready">Mark ready for use is greyed out</h2>
<p>Something required is still missing. The <strong>Review scenario</strong> step lists exactly what, each as a link to its field. See <a href="#/guide/mark-ready">Drafts, review and marking ready</a>.</p>

<h2 id="export-blocked">Export for LLEAP is unavailable</h2>
<p>The Manikin tab lists what needs fixing in red, for example a blood pressure written as words. Fix each in the editor. See <a href="#/guide/lleap-export">Export to Laerdal LLEAP</a>.</p>

<h2 id="password">I’ve forgotten my password</h2>
<p>Ask an Admin to set you a new one. It’ll be provisional, and you’ll choose your own when you sign in.</p>

<h2 id="lost-phone">I’ve lost the phone with my authenticator app</h2>
<p>Choose <strong>Use a recovery code</strong> when signing in. If you have none left, ask an Admin to reset two-step sign-in for you; you can then set it up again on your new phone.</p>

<h2 id="signed-out">I was signed out</h2>
<p>SimHub signs you out after a period of inactivity, or some hours after sign-in, as set by your organisation. Save drafts as you go when writing.</p>

<h2 id="deleted">I deleted something by mistake</h2>
<p>Deleted scenarios go to the recycle bin; an Admin can restore them. Organiser moves and phase deletions offer <strong>Undo</strong> straight away.</p>

<h2 id="more-help">Still stuck?</h2>
<p>Contact your SimHub administrator, and say which version you’re using: it’s at the foot of the menu under your name. If you’re the administrator, the project’s README and <code>docs/</code> folder cover installation, security and backups.</p>`
      },
      {
        id: 'about',
        title: 'About this version of SimHub',
        summary: 'Which version you’re using, what changed in it and what the numbers mean.',
        audience: 'all',
        keywords: 'version release about build number changelog change log what’s new whats new update upgrade dev development',
        related: ['troubleshooting', 'backup'],
        body: `
<p>Every release of SimHub has a version number, so you can tell which one your organisation runs, see what changed in it, and say which you’re using when you report a problem. It’s also at the foot of the menu under your name.</p>

<h2 id="this-version">The version you’re using</h2>
<div data-build-info></div>

<h2 id="numbers">What the numbers mean</h2>
<p>A version has three numbers, such as <strong>0.10.2</strong>:</p>
<ul>
  <li>The <strong>middle</strong> number goes up when a release adds or changes features.</li>
  <li>The <strong>last</strong> number goes up for a release that only fixes problems.</li>
  <li>While the <strong>first</strong> number is 0, SimHub is still taking shape, and a new feature release can change how things work. Version 1.0 will mark a stable release with a promised upgrade path.</li>
</ul>
<p>A version ending in <strong>-dev</strong>, such as <code>0.10.0-dev+1a2b3c4</code>, is a development build made between releases. It includes changes newer than 0.10.0 that aren’t in a release yet, and the letters after the <strong>+</strong> identify exactly which.</p>

<div class="g-callout note"><p>Backups record the version that made them. Restoring a backup into an older version of SimHub warns first: data written by a newer version may use features the older one doesn’t know about.</p></div>`
      }
    ]
  }
];

if (typeof module !== 'undefined') module.exports = { GUIDE_TOPICS };
