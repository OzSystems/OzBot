// /notifications: turn your Discord announcement pings on or off with buttons, and a link to the rest of your settings
// on the website. OzSystems keeps the choices and gives or takes the roles; the bot only asks it to, since its role
// sync would undo a role the bot changed by itself.

import { ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder, MessageFlags, SlashCommandBuilder } from 'discord.js';

const TIMEOUT_MS = 10_000;
const NAME = 'notifications';

/** The announcements, by OzSystems' name for each setting, as on the website's Notifications page. */
export const ANNOUNCEMENTS = {
  news_general: { label: 'General', description: 'News about OzSystems and all the Oz projects. Also puts new articles in your OzBays bell menu.' },
  ozbays_updates: { label: 'OzBays', description: 'Changes to OzBays and its features.' },
  ozserver_updates: { label: 'OzServer', description: 'Changes to OzServer and its features.' },
  ozpax_updates: { label: 'OzPAX', description: 'Changes to OzPAX and its features.' },
  status_updates: { label: 'Status', description: 'Outages and maintenance on any OzSystems service.' },
};

const settingsButton = (config) =>
  new ButtonBuilder().setStyle(ButtonStyle.Link).setLabel('All settings on the website').setURL(`${config.ozsystems.url}/profile/notifications`);

/** The reply: each announcement, whether it is on, and a button that switches it. */
export function panel(settings, config) {
  const shown = Object.entries(ANNOUNCEMENTS).filter(([name]) => name in settings);

  const embed = new EmbedBuilder()
    .setColor(0x2fd3a4)
    .setTitle('Your Discord pings')
    .setDescription([
      'Press a button to turn a ping on or off.',
      ...shown.map(([name, { label, description }]) => `${settings[name] ? '🔔' : '🔕'} **${label}**: ${settings[name] ? 'on' : 'off'}\n${description}`),
    ].join('\n\n'))
    .setFooter({ text: 'Your roles update within a few seconds. Emails are on the website.' });

  // The button carries what it will set, not "switch", so pressing it twice does no more than pressing it once
  const buttons = shown.map(([name, { label }]) =>
    new ButtonBuilder()
      .setCustomId(`${NAME}:${name}:${settings[name] ? 'off' : 'on'}`)
      .setLabel(label)
      .setEmoji(settings[name] ? '🔔' : '🔕')
      .setStyle(settings[name] ? ButtonStyle.Success : ButtonStyle.Secondary),
  );

  return {
    content: '',
    embeds: [embed],
    components: [
      ...(buttons.length ? [new ActionRowBuilder().addComponents(buttons)] : []),
      new ActionRowBuilder().addComponents(settingsButton(config)),
    ],
  };
}

function notLinked(config) {
  return {
    content: 'Your Discord account is not linked to OzSystems yet. Link it to choose what you are pinged about.',
    embeds: [],
    components: [
      new ActionRowBuilder().addComponents(
        new ButtonBuilder().setStyle(ButtonStyle.Link).setLabel('Link Discord').setURL(`${config.ozsystems.url}/profile/discord/refresh`),
        settingsButton(config),
      ),
    ],
  };
}

/** Reads the member's settings, or saves the ones given. Returns { reply } to show, or { problem } to tell them. */
async function ask(discordId, settings, { config, log, fetch: fetchFn = fetch }) {
  if (!config.ozsystems.token) {
    log.warn('/notifications: OZSYSTEMS_BOT_TOKEN is not set');
    return { problem: "Pings can't be changed here yet. You can change them on the website." };
  }

  let response;
  let body;
  try {
    response = await fetchFn(`${config.ozsystems.url}/api/v1/bot/notifications/${discordId}`, {
      method: settings ? 'PATCH' : 'GET',
      headers: {
        Authorization: `Bearer ${config.ozsystems.token}`,
        Accept: 'application/json',
        ...(settings && { 'Content-Type': 'application/json' }),
      },
      body: settings ? JSON.stringify({ settings }) : undefined,
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    body = response.ok ? await response.json() : null;
  } catch (err) {
    log.warn(`/notifications could not reach OzSystems: ${err.message}`);
    return { problem: "Couldn't reach OzSystems just now. Try again shortly." };
  }

  if (response.status === 403) {
    return { problem: 'Your OzSystems account is not active, so its settings cannot be changed.' };
  }
  if (!response.ok) {
    const hint = [401, 404].includes(response.status) ? '; check OZSYSTEMS_BOT_TOKEN on both' : '';
    log.warn(`/notifications: OzSystems answered ${response.status}${hint}`);
    return { problem: "Pings can't be changed here just now. You can change them on the website." };
  }

  return { reply: body.linked ? panel(body.settings, config) : notLinked(config) };
}

const problemReply = (problem, config) => ({ content: problem, components: [new ActionRowBuilder().addComponents(settingsButton(config))] });

export default {
  data: new SlashCommandBuilder().setName(NAME).setDescription('Choose which announcements ping you on Discord'),

  async execute(interaction, context) {
    const { reply, problem } = await ask(interaction.user.id, null, context);
    await interaction.editReply(reply ?? problemReply(problem, context.config));
  },

  async press(interaction, context) {
    const [, name, value] = interaction.customId.split(':');
    if (!Object.hasOwn(ANNOUNCEMENTS, name) || !['on', 'off'].includes(value)) {
      return;
    }

    const { reply, problem } = await ask(interaction.user.id, { [name]: value === 'on' }, context);
    if (reply) {
      await interaction.editReply(reply);
    } else {
      // The buttons stay, to try again
      await interaction.followUp({ ...problemReply(problem, context.config), flags: MessageFlags.Ephemeral });
    }
  },
};
