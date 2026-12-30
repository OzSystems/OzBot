# OzBot

The OzSystems Discord bot. It stays connected to Discord, answers slash commands, and reads OzSystems' database
directly, so members only see the commands they're allowed to use.

## Commands

| Command    | Does                                                                                         | Who sees and can use it |
| ---------- | -------------------------------------------------------------------------------------------- | ----------------------- |
| `/bot-restart` | Restarts the bot. The reply changes to "Restarted" once it is back.                          | **Bot Admin** attribute |
| `/bot-status`  | Sets the bot's Discord status (custom, or Playing/Watching/…). No text clears it. Survives restarts. | **Bot Admin** attribute |
| `/status`  | `report` a problem, set `maintenance`, or `update` what is on the status page. Each opens a form. | **Manage OzSystem Status Page** attribute |
| `/usage`   | How many times each command was used in the last 24 hours, 7 days and 30 days. | **Bot Admin** attribute |
| `/relink`  | A button to link Discord to OzSystems, or refresh the connection (`/profile/discord/refresh`). Server roles update straight away. | Everyone |
| `/me`      | Your OzSystems account: name, CID, how sites show your name, roles, the sites you use and your Discord connection. Never your email. | Everyone |
| `/notifications` | Turn your Discord announcement pings on or off with buttons (general, OzBays, OzServer, OzPAX, and status once it has a role), and a link to the rest of your settings on the website. | Everyone |
| `/flight`  | The 4 flights that would carry the most OzPAX passengers waiting now, from OzPAX's planner. Optional: from, to, aircraft type, longest distance. | Everyone |
| `/stats`   | Your own controlling and flying. Hours in ADC, TMA and ENR and sessions this month, quarter and year, with your top 3 positions; flights, passengers, top route, airports, aircraft and bay this month and year. | Everyone |
| `/feature` | Pick the project, fill in a form, and it is posted in #feature-requests tagged with the project, pinging the Lead Developer role. | Everyone |
| `/bug`     | The same for #bugs: what went wrong, steps to make it happen again, and where. | Everyone |

`/feature` and `/bug` post as the bot and mention the member, so they follow the thread. One post of each kind per
member every two minutes. Posts get only their project's tag; staff add Investigating and Fixed by hand. The forums' tags
are found by name, and the bot adds a missing project tag when it starts. The role pinged is `DISCORD_REPORT_PING_ROLE`
(Lead Developer by default). `/flight` needs OzPAX's `OZPAX_BOT_TOKEN` set on both sides.

`/stats` reads OzServer-API (`OZSERVER_SESSIONS_TOKEN`, its `SESSIONS_TOKEN`), OzPAX (`OZPAX_BOT_TOKEN`) and OzBays
(`OZBAYS_BOT_TOKEN`), each value set on both sides. If one can't be read, the others still show. Periods are in UTC.

`/notifications` changes the same settings as the website's Notifications page, through OzSystems (`OZSYSTEMS_BOT_TOKEN`,
the same value on both sides), which then updates the member's roles. The bot never gives or takes these roles itself:
the role sync would undo it. Without the token, the command only links to the website.

`/status` puts reports on System-Status, the status page (`OZSTATUS_BOT_TOKEN`, the same value on both sides), which then tells its
subscribers. With the same token, the bot tells the status page every minute that it is connected to Discord; three minutes
without that and it shows as down. When its checks find an outage, the status page posts a message to staff as this bot; the
bot answers its buttons, for members with the same attribute as `/status`. A service added to System-Status's `config/status.php` also goes in `SERVICES` in
`src/commands/statusPage.js`.

`/usage` counts each time a command ran for someone allowed to use it (for `/feature` and `/bug`, each post made), by
the hour, in `usage.json` in the data volume, kept 31 days. Nothing about who used a command is kept.

Replies are only shown to the person who used the command. Discord always shows every command to server admins
(Administrator or Manage Server); they still can't use an attribute command without the attribute.

### Adding a command

Make a file in `src/commands/` like `status.js` and list it in `src/commands/index.js`:

```js
export default {
  attribute: 'bot admin',          // the OzSystems attribute needed to see and use it; leave out for everyone
  data: new SlashCommandBuilder().setName('ping').setDescription('Check the bot is alive'),
  async execute(interaction, { db, state, log }) {
    await interaction.editReply('Pong'); // the reply is already deferred
  },
};
```

A new attribute is made on OzSystems in a migration, in the **Bot** group:
`Attributes::add('my attribute', 'Bot', 'What it lets someone do')`. Which roles have it is then set on the website.

## How it works

**Who can use a command.** When someone runs a command that names an attribute, the bot looks up the OzSystems
account linked to their Discord ID and checks the attribute: given directly, through a role, or as a Lead
Developer. Accounts that aren't linked or are suspended are refused, and so is everyone while the database can't be read.

**Who sees a command.** Every few minutes (`VISIBILITY_SYNC_MINUTES`) the bot works out who has each command's
attribute and tells Discord to show the command to those members only (Discord allows up to 100 per command).
Restricted commands are registered hidden, so until this has run they show
only to server admins. Discord only lets a person with Manage Server choose who sees commands, so a server admin
approves it once (below).

**The relink role** is given by OzSystems' role sync (every 10 minutes) to members who aren't linked and to linked members whose
Discord sign-in OzSystems doesn't keep yet. Members who take OzSystems off their Discord account lose their roles
at the next sync and are told by DM (or in the not-linked channel if their DMs are closed). All of that is OzSystems'
`discord:sync-roles`; the bot only offers `/relink`.

## Settings

All of them come from the environment; see [.env.example](.env.example). Locally they are read from `.env`, which is
never committed.

### The database

OzSystems' database is the `ozsystems-db` container on the same VPS. The bot reaches it over the private Docker network
`ozsystems`, with `DB_HOST=ozsystems-db` and `DB_SSL=off` (it never leaves the server), using the `ozbot` login, which can
only read.

The bot only reads the users, roles and attribute tables. Members' Discord sign-ins are encrypted by OzSystems,
and the bot can't read them; it only sees whether one is kept.

### The one-time approval (who sees commands)

1. In the Discord developer portal, under the application's **OAuth2 > Redirects**, add `http://localhost:53682/`.
2. On the VPS: `cd /opt/ozsystems-bot && docker compose exec bot node src/authorise.js`. Open the address it prints,
   signed in to Discord as a server admin, and approve.
3. The browser goes to `http://localhost:53682/?code=…` and shows an error; that's expected. Copy the whole
   address and run `docker compose exec bot node src/authorise.js "<the address>"`.

It's kept in the data volume and renewed by itself. If the admin who approved it leaves or takes it away, the
logs say so; run it again as another admin. Until then, members' access still follows their attributes, but
Discord stops updating who sees the commands.

## Running it

On your own computer (Node 22): `npm install`, then `npm run dev`. That starts the bot again whenever it exits, as
Docker does on the VPS, so `/bot-restart` works. Only run one copy at a time: every running copy answers every command.

Tests: `npm test`.

## The VPS

It runs on the OzSystems VPS in `/opt/ozsystems-bot`, as the `ozsystems-bot` container:

- `restart: unless-stopped`, so `/bot-restart` (which exits the process) and a VPS reboot both bring it back
- 256 MB memory cap; about 30 MB in use
- the status, heartbeat and approval are kept in the `ozsystems-bot-data` volume; `.env` (mode 600) is kept next to the code
- a healthcheck fails if the bot has not been connected to Discord for three minutes

```sh
cd /opt/ozsystems-bot
docker compose up -d --build     # after new code or a changed .env
docker compose logs -f           # what it is doing
docker compose restart           # restart without Discord
```



A deploy replaces everything but `.env`, then runs `docker compose up -d --build`.

### Continuous deployment

**A push to `main` is a production deploy**. GitHub Actions ([`deploy.yml`](.github/workflows/deploy.yml)) signs in to the VPS and runs
[`deploy/ozsystems-bot-deploy`](deploy/ozsystems-bot-deploy) there. `/opt/ozsystems-bot` is a checkout of this repo (public, so the
VPS fetches it without a key):

```
git fetch  →  reset to origin/main  →  build image  →  up -d  →  wait for healthy
```

The health check gates the deploy. If the new container is not connected to Discord within about three minutes, the VPS
resets to the previous commit and rebuilds, so a bad push leaves the previous version running, and the workflow fails. `.env`
and the `ozsystems-bot-data` volume are outside git and survive deploys.

To deploy again, run the workflow from the Actions tab, or `ozsystems-bot-deploy` on the VPS.

The repository's secrets are `DEPLOY_HOST`, `DEPLOY_USER`, `DEPLOY_KNOWN_HOSTS` (the VPS's SSH host key line) and `DEPLOY_KEY`. The
key's line in `/home/deploy/.ssh/authorized_keys` starts with
`restrict,command="sudo -u ubuntu /usr/local/bin/ozsystems-bot-deploy"`, so it can do nothing else.

Setting it up again on a new host (once), with the `deploy` user from the Dashboard's `server/README.md`:

```sh
sudo git clone https://github.com/OzSystems/OzBot.git /opt/ozsystems-bot && sudo chown -R ubuntu: /opt/ozsystems-bot
sudo docker network create ozsystems   # if the server does not have it yet
# put .env in /opt/ozsystems-bot (mode 600), then:
sudo install -m 755 /opt/ozsystems-bot/deploy/ozsystems-bot-deploy /usr/local/bin/
sudo install -m 440 /opt/ozsystems-bot/deploy/sudoers /etc/sudoers.d/ozsystems-bot-deploy && sudo visudo -c
```

A change to the deploy script in this repo reaches the VPS only when installed again with the last two lines.
