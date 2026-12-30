// /status: put a problem or maintenance on the status page, and update or resolve what is there. Each opens a form.
// The status page tells its subscribers and Discord.
//
// When its checks find something down, the status page also sends staff a message as this bot (its StaffAlert). The buttons
// on that come here: status:investigating:<report> and status:update:<report>:<state>.

import { LabelBuilder, MessageFlags, ModalBuilder, SlashCommandBuilder, StringSelectMenuBuilder, TextInputBuilder, TextInputStyle } from 'discord.js';
import { askStatusPage } from '../statusPage.js';

const NAME = 'status';

/** The status page's components (its config/status.php), by its name for each. */
export const SERVICES = {
  ozsystems: 'OzSystems',
  ozbays: 'OzBays',
  'ozserver-api': 'OzServer API',
  'ozserver-website': 'OzServer website',
  ozpax: 'OzPax',
  bot: 'Discord Bot',
};

const STATES = { noticed: 'Issue Noticed', scheduled: 'Scheduled', in_progress: 'In progress', investigating: 'Investigating', identified: 'Identified', monitoring: 'Monitoring', resolved: 'Resolved', cancelled: 'Cancelled' };

const clip = (text, length) => (text.length > length ? `${text.slice(0, length - 1)}…` : text);

function text(id, label, { style = TextInputStyle.Short, required = true, max, placeholder, description }) {
  const input = new TextInputBuilder().setCustomId(id).setStyle(style).setRequired(required).setMaxLength(max);
  if (placeholder) {
    input.setPlaceholder(placeholder);
  }
  const field = new LabelBuilder().setLabel(label).setTextInputComponent(input);
  return description ? field.setDescription(description) : field;
}

function select(id, label, options, { max = 1, placeholder } = {}) {
  const menu = new StringSelectMenuBuilder().setCustomId(id).setRequired(true).setMinValues(1).setMaxValues(max).addOptions(options);
  if (placeholder) {
    menu.setPlaceholder(placeholder);
  }
  return new LabelBuilder().setLabel(label).setStringSelectMenuComponent(menu);
}

const services = () =>
  select('components', 'Services affected', Object.entries(SERVICES).map(([value, label]) => ({ value, label })), { max: Object.keys(SERVICES).length, placeholder: 'Choose one or more' });
const details = (placeholder) => text('message', 'Details', { style: TextInputStyle.Paragraph, max: 1500, placeholder });
const changes = [
  { value: 'same', label: 'No change', description: 'Only add a message' },
  { value: 'investigating', label: 'Investigating', description: 'Someone is looking into a problem' },
  { value: 'identified', label: 'Identified', description: 'The cause of a problem is known' },
  { value: 'monitoring', label: 'Monitoring', description: 'A problem is fixed, and being watched' },
];
const RESOLVED = { value: 'resolved', label: 'Resolved', description: 'A problem is over, or maintenance has finished' };
const updateMessage = () => text('message', 'Message', { style: TextInputStyle.Paragraph, max: 1500 });
const TIME_HINT = 'UTC, as 2027-01-31 09:30';

const form = (action, title, ...fields) => new ModalBuilder().setCustomId(`${NAME}:${action}`).setTitle(title).addLabelComponents(...fields);

export const forms = {
  report: () =>
    form(
      'report',
      'Report a problem',
      select('kind', 'What is it?', [
        { value: 'outage', label: 'Outage', description: "It can't be used. Counts against uptime." },
        { value: 'degraded', label: 'Degraded', description: 'Slow, or partly broken.' },
      ]),
      services(),
      text('title', 'Title', { max: 120, placeholder: 'OzBays is not assigning bays' }),
      details('What people will notice, and what is being done'),
      text('started_at', 'Started', { required: false, max: 16, description: `${TIME_HINT}. Leave blank for now.` }),
    ),

  maintenance: () =>
    form(
      'maintenance',
      'Set maintenance',
      services(),
      text('title', 'Title', { max: 120, placeholder: 'OzBays upgrade' }),
      details('What is happening, and what people will notice'),
      text('started_at', 'Starts', { required: false, max: 16, description: `${TIME_HINT}. Leave blank for now.` }),
      text('expected_end_at', 'Expected end', { required: false, max: 16, description: `${TIME_HINT}. Leave blank to end it yourself.` }),
    ),

  update: (incidents) =>
    form(
      'update',
      'Update the status page',
      // The state goes with it, for "No change"
      select('incident', 'Which report?', incidents.map(({ id, title, state, affects }) => ({ value: `${id}:${state}`, label: clip(title, 100), description: clip(`${STATES[state]}: ${affects}`, 100) }))),
      select('state', 'It is now', [
        ...changes,
        { value: 'in_progress', label: 'In progress', description: 'Start planned maintenance early' },
        RESOLVED,
        { value: 'cancelled', label: 'Cancelled', description: "Planned maintenance that won't happen" },
      ]),
      updateMessage(),
    ),

  /** From the button on a message to staff, so for that report only. */
  updateOne: (id, state) => form(`update:${id}:${state}`, 'Update the status page', select('state', 'It is now', [...changes, RESOLVED]), updateMessage()),
};

/** '' for blank, 'YYYY-MM-DD HH:MM', or null when it is neither. */
export function parseTime(value) {
  const typed = value.trim();
  if (typed === '') {
    return '';
  }
  const match = /^(\d{4}-\d{2}-\d{2})[ T](\d{1,2}:\d{2})$/.exec(typed);
  return match ? `${match[1]} ${match[2].padStart(5, '0')}` : null;
}

export default {
  attribute: 'Manage OzSystem Status Page',
  // Opens a form. Its access is checked again when the form comes back.
  modal: true,

  data: new SlashCommandBuilder()
    .setName(NAME)
    .setDescription('Manage the OzSystems status page')
    .addSubcommand((sub) => sub.setName('report').setDescription('Report an outage or a problem'))
    .addSubcommand((sub) => sub.setName('maintenance').setDescription('Set maintenance, now or for later'))
    .addSubcommand((sub) => sub.setName('update').setDescription('Update or resolve something on the status page')),

  async execute(interaction, context) {
    const action = interaction.options.getSubcommand();

    if (action !== 'update') {
      await interaction.showModal(forms[action]());
      return;
    }

    // Quickly: the form has to be shown within three seconds
    const { body, problem } = await askStatusPage('/incidents', context, { timeout: 1500 });
    if (problem || body.incidents.length === 0) {
      await interaction.reply({ content: problem ?? 'Nothing is open on the status page.', flags: MessageFlags.Ephemeral });
      return;
    }
    await interaction.showModal(forms.update(body.incidents));
  },

  /** "Post an update" opens a form. */
  opensForm: (customId) => customId.startsWith(`${NAME}:update:`),

  async press(interaction, context) {
    const [, action, id, state] = interaction.customId.split(':');

    if (action === 'update') {
      await interaction.showModal(forms.updateOne(id, state));
      return;
    }
    if (action !== 'investigating') {
      return;
    }

    const cid = Number((await context.db.member(interaction.user.id))?.cid);
    const data = { state: 'investigating', from: 'noticed', message: 'We are looking into it.', cid };
    const { body, problem } = await askStatusPage(`/incidents/${id}/updates`, context, { data });
    if (problem) {
      await interaction.followUp({ content: problem, flags: MessageFlags.Ephemeral });
      return;
    }

    context.log.info(`status page: ${interaction.user.tag} (CID ${cid}) is investigating incident ${id}`);
    await interaction.editReply(body.alert);
  },

  async submit(interaction, context) {
    const [, action, pressed, pressedState] = interaction.customId.split(':');
    const typed = (id) => interaction.fields.getTextInputValue(id)?.trim() ?? '';
    const chosen = (id) => [...interaction.fields.getStringSelectValues(id)];

    // The form is gone once it is sent, so what they wrote is given back to use again
    const refuse = (problem) => interaction.editReply({ content: clip(`${problem}\n\nNothing was posted. You wrote:\n>>> ${typed('message')}`, 2000), allowedMentions: { parse: [] } });

    const cid = Number((await context.db.member(interaction.user.id))?.cid);
    const data = { message: typed('message'), cid };
    let path = '/incidents';

    if (action === 'update') {
      const [state] = chosen('state');
      const [id, current] = pressed ? [pressed, pressedState] : chosen('incident')[0].split(':');
      path = `/incidents/${id}/updates`;
      data.state = state === 'same' ? current : state;
    } else {
      data.kind = action === 'maintenance' ? 'maintenance' : chosen('kind')[0];
      data.components = chosen('components');
      data.title = typed('title');

      for (const field of action === 'maintenance' ? ['started_at', 'expected_end_at'] : ['started_at']) {
        const time = parseTime(typed(field));
        if (time === null) {
          await refuse(`"${typed(field)}" isn't a time the bot can read. Use UTC, like 2027-01-31 09:30.`);
          return;
        }
        if (time !== '') {
          data[field] = time;
        }
      }
    }

    const { body, problem } = await askStatusPage(path, context, { data });
    if (problem) {
      await refuse(problem);
      return;
    }

    if (pressed && body.alert) {
      // The status page changes it too, within a minute
      await interaction.message?.edit(body.alert).catch((err) => context.log.warn(`could not change the message to staff: ${err.message}`));
    }

    context.usage?.record(NAME);
    context.log.info(`/status ${action} by ${interaction.user.tag} (CID ${cid}): incident ${body.id} is ${body.state}`);
    await interaction.editReply(`It's on the status page: **${body.title}** (${STATES[body.state]}). ${body.url}`);
  },
};
