import assert from 'node:assert/strict';
import { test } from 'node:test';
import { commands } from '../src/commands/index.js';

const command = commands.get('notifications');
const config = { ozsystems: { url: 'https://oz.test', token: 'bot_key' } };
const settings = { news_general: true, ozbays_updates: true, ozserver_updates: false, ozpax_updates: true };

/** Runs the command, or presses a button when given one, against an OzSystems that answers as given. */
async function run({ press, status = 200, body = { linked: true, settings }, down = false, token = 'bot_key' } = {}) {
  const seen = { asked: null, warned: [] };
  const interaction = {
    user: { id: '111', tag: 'jane' },
    customId: press,
    editReply: async (value) => (seen.reply = value),
    followUp: async (value) => (seen.followUp = value),
  };
  const context = {
    config: { ozsystems: { ...config.ozsystems, token } },
    log: { warn: (message) => seen.warned.push(message) },
    fetch: async (url, init) => {
      seen.asked = { url, init };
      if (down) {
        throw new Error('timeout');
      }
      return { ok: status === 200, status, json: async () => body };
    },
  };
  await (press ? command.press(interaction, context) : command.execute(interaction, context));
  return seen;
}

const rows = (reply) => reply.components.map((row) => row.toJSON().components);

test('/notifications is for everyone, and shows a button for each announcement and a link to the website', async () => {
  assert.equal(command.attribute, undefined);
  assert.equal(command.data.toJSON().default_member_permissions, undefined);

  const { asked, reply } = await run();
  assert.equal(asked.url, 'https://oz.test/api/v1/bot/notifications/111');
  assert.equal(asked.init.method, 'GET');
  assert.equal(asked.init.headers.Authorization, 'Bearer bot_key');

  const [toggles, [link]] = rows(reply);
  assert.deepEqual(toggles.map((b) => [b.label, b.custom_id]), [
    ['General', 'notifications:news_general:off'],
    ['OzBays', 'notifications:ozbays_updates:off'],
    ['OzServer', 'notifications:ozserver_updates:on'],
    ['OzPAX', 'notifications:ozpax_updates:off'],
  ]);
  assert.equal(link.url, 'https://oz.test/profile/notifications');
  assert.match(reply.embeds[0].toJSON().description, /🔕 \*\*OzServer\*\*: off/);
});

test('a button saves only its own setting for whoever pressed it, and shows the settings as saved', async () => {
  const { asked, reply } = await run({ press: 'notifications:ozserver_updates:on', body: { linked: true, settings: { ...settings, ozserver_updates: true } } });
  assert.equal(asked.url, 'https://oz.test/api/v1/bot/notifications/111');
  assert.equal(asked.init.method, 'PATCH');
  assert.deepEqual(JSON.parse(asked.init.body), { settings: { ozserver_updates: true } });
  assert.equal(rows(reply)[0][2].custom_id, 'notifications:ozserver_updates:off');
});

test('an unknown button does nothing', async () => {
  assert.equal((await run({ press: 'notifications:email_feedback:on' })).asked, null);
  assert.equal((await run({ press: 'notifications:news_general:maybe' })).asked, null);
});

test('someone not linked is sent to link, and an open panel is cleared', async () => {
  for (const press of [undefined, 'notifications:news_general:off']) {
    const { reply } = await run({ press, body: { linked: false, settings: null } });
    assert.match(reply.content, /not linked/);
    assert.deepEqual(reply.embeds, []);
    assert.equal(rows(reply)[0][0].url, 'https://oz.test/profile/discord/refresh');
  }
});

test('problems are explained with the website link, and leave an open panel to try again', async () => {
  for (const [options, message] of [
    [{ down: true }, /Couldn't reach OzSystems/],
    [{ status: 403 }, /not active/],
    [{ status: 401 }, /on the website/],
    [{ status: 500 }, /on the website/],
    [{ token: '' }, /on the website/],
  ]) {
    const { reply } = await run(options);
    assert.match(reply.content, message);
    assert.equal(rows(reply)[0][0].url, 'https://oz.test/profile/notifications');

    const pressed = await run({ ...options, press: 'notifications:news_general:off' });
    assert.match(pressed.followUp.content, message);
    assert.equal(pressed.reply, undefined);
  }
});
