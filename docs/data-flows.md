# Where SimHub data goes

This page is for information-governance and security reviewers. It lists
every place SimHub data can travel, who controls it, and how to switch it
off. It reflects the current release; if you find a flow that isn't here,
please report it (see [SECURITY.md](../SECURITY.md)).

## Summary

| Flow | Leaves your network? | On by default? | Who decides |
| --- | --- | --- | --- |
| Browser ↔ SimHub server | No (your server) | Yes | You (host it where you like) |
| Browser → third-party CDNs / font services | **No: none** | – | – |
| SimHub server → the internet | **No**: the server makes no outbound calls | – | – |
| AI assistant via the MCP server | **Yes**, to the AI provider you choose | **No**: needs an API key an Admin creates | Admin + the person running the assistant |
| HTTPS certificate (Caddy deployment) | Domain name only, to Let's Encrypt | Only with `deploy/compose.https.yaml` and a public name | You |
| Container image updates | Image pull from ghcr.io | Only when you pull | You |
| Audit trail to your log platform | Only if you ship container logs off-host | No | You |
| Backups | Only where you copy them | No | You |

## In detail

### The web app

Everything the browser loads — page, scripts, styles, icons and fonts — is
served by your SimHub server. Fonts (Geist), icons (Font Awesome) and the
PDF library (html2pdf.js) are bundled in `public/vendor/` rather than
fetched from Google Fonts or cdnjs, so opening SimHub makes **no request to
any third party**. The Content Security Policy enforces this: the browser
refuses scripts, styles, fonts and connections from anywhere but SimHub.

PDF export runs entirely in the browser. The two-step sign-in QR code is drawn
in the browser from data the server sends, so the secret never goes to a QR
service.

### The server

The SimHub server stores everything as files in its data directory
(`data/`, or the `simhub-data` Docker volume) and makes **no outbound network
connections**: no telemetry, update checks, licence checks or analytics. The
HTTPS deployment (`deploy/compose.https.yaml`) puts SimHub on a Docker
network with no internet route at all.

### AI assistants (MCP) — the flow to understand

The optional MCP server (`mcp/`) lets an AI assistant such as Claude Desktop
or Claude Code read and draft scenarios. **When it is used, scenario content
leaves your network and goes to the AI provider behind that assistant**,
under that provider's terms. Specifically:

- **What is sent**: whatever the assistant reads through its tools, which can
  include the scenario template, programme names, search results, full
  scenario documents (patient history, vitals, faculty notes, debrief plans)
  and the text the assistant writes back. Attached files are uploaded *to*
  SimHub from the assistant's computer; their contents reach the provider only
  if the assistant reads them.
- **Who it acts as**: the user the API key belongs to, with that user's role.
  A key can read anything that user can read, create and update scenarios
  (new ones arrive as drafts needing human approval), and can never delete
  anything, manage users or download backups.
- **Where it runs**: the MCP server runs on the assistant user's own computer,
  not on the SimHub server. It needs the SimHub address and the API key.
- **Off by default**: nothing flows until an Admin creates an API key (Users →
  API keys) and someone configures an assistant with it. Scenarios a key
  creates are marked as coming from that key and its user, the key's last use
  is shown on the Users page, and key creation, revocation and refused key
  requests are in the audit log.

Before enabling it:

1. Confirm the AI provider and plan meet your organisation's requirements
   (data processing agreement, retention, whether inputs are used for
   training, data residency). Enterprise or API plans usually differ from
   consumer ones here.
2. Record the flow in your data protection impact assessment, if you hold one.
3. Keep identifiable patient information out of scenarios, as simulation
   practice already requires. Scenarios should describe fictional patients.
4. Prefer keys belonging to an Editor allocated only to the programmes the
   assistant needs, or to a Read-Only user for read-only use.
5. Revoke keys that are no longer needed (Users → API keys). Revoking takes
   effect immediately.

### Exports you trigger

PDFs, LLEAP themes, CSV exports and the scenario-library backup are downloaded
to the device of the person who asks for them. From then on they are ordinary
files under your normal device and file-sharing controls. Every export is
recorded in the audit log with who made it.

## Import from iRIS

An Administrator importing iRIS briefing PDFs reads them **in their own
browser** with pdf.js, which SimHub serves itself (`public/vendor/pdfjs`); no
request goes to Mozilla or anyone else. The text, and the PDF so it can be
attached to the scenario, go only to your SimHub server over the same
connection as everything else.
