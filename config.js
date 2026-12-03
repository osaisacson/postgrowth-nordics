/*
 * Site configuration. This is the only file you need to edit to run your own copy.
 *
 * The Google Sheet must be shared as "Anyone with the link can view".
 * Each entry in `sections` is one page on the site and reads one tab of the sheet.
 * Column names below must match the header row of that tab exactly (case-insensitive).
 * Columns you don't list are ignored, so helper columns in the sheet never show up.
 */
window.SITE_CONFIG = {
  title: "Post-growth Nordics",
  tagline: "The Nordic Network for Postgrowth Research",

  // The long ID in the sheet's URL: docs.google.com/spreadsheets/d/<THIS PART>/edit
  sheetId: "1EwwjCkRdt2_nlANZE8w-XMKT0FVkQz_VPKJEVKkPELI",

  // Password box shown before the site (see gate.js). This is a soft gate to keep the site
  // out of casual view while it isn't public yet: it is NOT real security, since the site's
  // files and the sheet stay readable to anyone who looks for them.
  // The value is the SHA-256 hash of the password, so the password itself isn't in the source.
  // Current password: the one shared with the network. To change it, run this in a browser
  // console and paste the result here:
  //   crypto.subtle.digest("SHA-256", new TextEncoder().encode("new password"))
  //     .then(b => console.log([...new Uint8Array(b)].map(x => x.toString(16).padStart(2, "0")).join("")))
  // To switch the gate off and make the site public, set this to "" (or delete the line).
  passwordHash: "1c8bfe8f801d79745c4631d09fff36c82aa37fc4cce4fc946683d7b336b63032",

  // The About page (the front page). Plain HTML is allowed here, because this file is
  // not editable by the public. Every <h2>, <h3> and <h4> appears in the "On this page" list.
  intro: `
    <h2>The Nordic Network for Postgrowth Research</h2>

    <h3>Mission Statement</h3>
    <p>The Nordic Network for Postgrowth Research is a collaboration platform for people interested in
    postgrowth- and degrowth-related research, with focus on the Nordic countries. Its members envision a
    future where economic research and practices serve well-being for all within environmental limits.
    Anyone interested can freely join the network by subscribing to its mailing list.</p>
    <p>The main purpose of the network is to facilitate research that addresses challenges and opportunities
    for postgrowth and degrowth futures in the Nordic countries. This includes Iceland, Finland, Sweden,
    Denmark, and Norway. These countries share important political, economic, and sociocultural similarities
    that makes regional collaboration especially relevant.</p>
    <p>In these countries, postgrowth and degrowth research has limited outreach outside of academia so far,
    although recent developments indicate increasing interest. Therefore, the second purpose of the network
    is to support dialogue between the academic and non-academic world on postgrowth and degrowth futures.
    It also supports stronger connections between academic theories and real-world practices.</p>
    <p>The network facilitates:</p>
    <ul>
      <li>exchange on relevant issues in science and policy</li>
      <li>the development of a coordinated research agenda and understanding of terminology</li>
      <li>research collaborations</li>
      <li>public advocacy for postgrowth and degrowth research</li>
    </ul>

    <h3>Structure of the network</h3>
    <p>The network is organised around principles of decentralised organisation. Any member can freely
    communicate with the rest of the network through a common mailing list. Activities are carried out in
    self-organised working groups. A coordination group maintains the functional run of the network. It exists
    mostly as a digital platform, but it also facilitates physical gatherings. Activities are carried out by
    members on a voluntary basis. Its bureaucratic structure is kept to a minimum to ensure that efforts are
    spent on content-related activities rather than administrative tasks.</p>

    <h4>Mailing list</h4>
    <p>Any person interested can join the network by subscribing, and leave the network by unsubscribing,
    to the network mailing list at the following link:</p>
    <p><a href="https://gaggle.email/join/postgrowth.nordics@gaggle.email" target="_blank" rel="noopener">https://gaggle.email/join/postgrowth.nordics@gaggle.email</a></p>
    <p>The mailing list can be used by anyone who has subscribed to it for sharing messages with the other
    members of the list. Contributions must conform to the mission statement of the network, including its
    code of conduct, and should be related to postgrowth and degrowth research in the context of the Nordic
    countries. Typical elements shared by members may include: events (academic and non-academic),
    publications, research collaborations, general discussions, job opportunities. To ensure that the email
    list stays an exclusive and edifying channel for our mission, members using the list should always
    consider whether their message is of (potential) relevance for all network members. To facilitate this,
    members make sure to use informative email subjects (including when forwarding messages), and to stay on
    topic when replying to a message.</p>

    <h4>Working groups</h4>
    <p>Working groups can be constituted by members who wish to collaborate on a specific topic and/or
    activity. Working groups are freely created and dissolved by notifying the coordination group. Each
    working group has a reference person.</p>

    <h4>Coordination group</h4>
    <p>The coordination group is composed of five to seven members who are elected every year. As much as
    possible, the composition of the coordination group should reflect the diversity among members (gender,
    country of origin, disciplinary background, etc.). It is responsible for:</p>
    <ul>
      <li>the functional management of the network</li>
      <li>managing the communication tools (email account, email list) and a contact directory</li>
      <li>keeping track of activities of the network</li>
      <li>supporting the evolution of the network and its activities.</li>
    </ul>
    <p>A first &ldquo;interim&rdquo; coordination group was appointed on the 23/02/2023 for 1 year. It is
    composed of: Elisabeth Veivåg Helseth (Norway), Lina Isacs (Sweden), Satu Helenius (Finland), Thomas
    Røkås (Norway), and Lukas Godé (Norway). The interim coordination group has a particular mandate focused
    on the functional establishment of the network. The coordination group can be reached at the following
    e-mail address: <a href="mailto:postgrowth.nordics@gmail.com">postgrowth.nordics@gmail.com</a>.</p>

    <h3>Code of conduct</h3>
    <p>Activities carried out and positions taken by individuals or groups of members remain under their own
    responsibility. All initiatives that have an explicit connection to the network must stay in line with
    the mission statement. Language and positions that are racist, homophobic, sexist, disablist,
    discriminating or offensive in any way are not tolerated. The coordination group can exclude any member
    who does not respect the code of conduct.</p>
  `,

  // Shown at the end of the About page. {sheetUrl} becomes the link to the sheet.
  contribute: `
    <h3>Contribute</h3>
    <p>Content is community-maintained in an <a href="{sheetUrl}" target="_blank" rel="noopener">open Google Sheet</a>.
    You can add new content to any of its tabs to make it appear on the site. We work on a principle of radical
    transparency, and will moderate the sheet and edit (or remove) any content accordingly. This means you may
    sometimes see content that has not yet been approved by us. Check back in a week, and if it is there still it
    should be legit. If you still see something which should not be here, please contact
    <a href="mailto:postgrowth.nordics@gmail.com">postgrowth.nordics@gmail.com</a>.</p>
  `,

  // The graph in the right-hand column. "home" is the central node (the About page).
  // Clicking a dot opens it and the graph drills down one level, following `children`.
  graph: {
    rootLabel: "Post-growth Nordics",
    children: {
      home: ["country"],          // start page: the countries, radiating from the centre
      country: ["nodes"],         // a country: its nodes
      nodes: ["people"],          // a node: the people affiliated with it
      people: ["topic"],          // a person: the topics they work with
      topic: ["people"],          // a topic: the people working with it
      library: ["topic", "people"],
    },
    fallback: { country: ["people"] }, // a country with no nodes yet shows its people
    parents: { country: ["home"], nodes: ["country"], people: ["nodes"] }, // shown faintly, to step back up
  },

  // Shared "hub" values that link entries together, like tags in Obsidian.
  // Every distinct value becomes its own page (e.g. #/topic/energy) and a dot in the graph.
  hubs: {
    topic: { label: "Topics", color: "#a8d5b5" },
    country: { label: "Countries", color: "#2f7d55" },
  },

  /*
   * One entry per page. `column` always means the column name in the sheet (header row);
   * `label` is what the site shows. Labels are set here, not taken from the sheet,
   * so editing a header in the sheet never changes the site. If you rename a column
   * in the sheet, update its `column` here to match.
   */
  // Table columns can take a `width` so tables in different groups line up.
  //
  // On phones each row is shown as a compact card instead of a table, with no column names:
  //   card.title  the bold first line (defaults to `title`)
  //   card.meta   columns shown as one small grey line under it, joined with " · "
  //   card.chips  a column shown as tags at the bottom
  // Columns not named in `card` are left off the card; the full details are one tap away.
  // A meta column that is the current grouping is skipped, since the group heading already says it.
  sections: [
    {
      id: "library",
      label: "Library",
      tab: "Library",
      gid: "486577674",
      headerRow: 2,
      color: "#1f5c40",
      title: "Reference",                     // the column that names each item
      addText: "Suggest additional materials", // followed by "here ↗"
      searchPlaceholder: "Search by title, topic, year…",
      table: [
        { label: "Name", column: "Reference", width: "22%" },
        { label: "Title", column: "Title", width: "46%" },
        { label: "Topics", column: "Topics", chips: true },
      ],
      card: { title: "Title", meta: ["Reference"], chips: "Topics" },
      groups: [
        { label: "Alphabetically" },
        { label: "Topics", column: "Topics" },
      ],
      // the box on an item's own page
      properties: [
        { label: "Title", column: "Title" },
        { label: "Citation", column: "Citation" },
        { label: "Link", column: "Url", url: true },
        { label: "Topics", column: "Topics" },
        { label: "Network members", column: "Connections to PGN (eg member authors)" },
      ],
      description: "Comments",                 // shown as text under the box
      modified: "Sheet modified",              // set by the sheet script; shown small at the bottom
      // Relationship columns. Values can be several, separated by commas.
      //   hub:     links entries that share a value (topics, countries)
      //   section: links to the entry in another tab whose name matches the value
      relations: [
        { column: "Topics", hub: "topic" },
        { column: "Connections to PGN (eg member authors)", section: "people" },
      ],
    },
    {
      id: "nodes",
      label: "Nodes",
      tab: "Nodes",
      gid: "1999306781",
      headerRow: 2,
      color: "#43a06b",
      title: "Name",
      addText: "Suggest additional nodes",
      searchPlaceholder: "Search nodes…",
      list: true,                              // a plain list instead of a table
      groups: [{ label: "Country", column: "Country" }],
      properties: [
        { label: "Country", column: "Country" },
        { label: "Website", column: "Url", url: true },
      ],
      description: "Description",
      modified: "Sheet modified",
      relations: [
        { column: "Country", hub: "country" },
      ],
    },
    {
      id: "people",
      label: "People",
      tab: "People",           // tab name in the sheet
      gid: "1031118613",       // the number after #gid= when that tab is open (used for the "here" links)
      headerRow: 2,            // the row that holds the column names
      // approvedColumn: "Approved", // optional: only show rows where this checkbox column is ticked
      color: "#79c08f",        // colour of these entries in the graph (all greens)
      title: "Name",
      addText: "Want to join this table? Add yourself",
      searchPlaceholder: "Search by name, country, affiliation, topic…",
      table: [
        { label: "Name", column: "Name", width: "19%" },
        { label: "Country", column: "Country", width: "12%" },
        { label: "Affiliations", column: "Affiliations", width: "20%" },
        { label: "Topics", column: "Topics", chips: true },
        { label: "Email", column: "Email", width: "21%" },
      ],
      card: { title: "Name", meta: ["Affiliations", "Country"], chips: "Topics" },
      groups: [
        { label: "Country", column: "Country" },
        { label: "Affiliation", column: "Affiliations" },
        { label: "Topics", column: "Topics" },
        { label: "Alphabetically" },
      ],
      properties: [
        { label: "Country", column: "Country" },
        { label: "Affiliations", column: "Affiliations" },
        { label: "Topics", column: "Topics" },
        { label: "Email", column: "Email", email: true },
        { label: "Links", column: "Links", url: true },
      ],
      description: "Description",
      modified: "Sheet modified",
      relations: [
        { column: "Affiliations", section: "nodes" },
        { column: "Topics", hub: "topic" },
        { column: "Country", hub: "country" },
      ],
    },
  ],
};
